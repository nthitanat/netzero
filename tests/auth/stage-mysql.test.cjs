const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { createDisposableDatabase } = require('./mysqlFixture.cjs');
const { createTransactionRunner } = require('../../netzero-server/src/config/withTransaction');
const { createAuthOperationService } = require('../../netzero-server/src/services/AuthOperationService');

let fixture, transaction, workers, now;
const key = randomBytes(32);
const ref = () => randomBytes(32).toString('base64url');
const binding = (clientId = 'client-a', browser = ref()) => ({
  id: ref(), browser, clientId, platform: 'asem', purpose: 'login',
  journey: browser, attemptId: ref(), grant: ''
});
const claim = (service, target, options = {}) => service.claimStage({
  binding: target, owner: ref(), inputRevision: 1, inputDigest: service.digest(['proof']),
  expiresAt: now + 600000, kind: 'password', ...options
});
before(async () => {
  fixture = await createDisposableDatabase();
  for (const table of ['20-auth_admission', '21-auth_operations']) await fixture.apply(`netzero-server/sql/seed/create/${table}.sql`);
  transaction = createTransactionRunner(fixture.pool);
  now = Date.now();
  workers = Array.from({ length: 2 }, () => createAuthOperationService({ withTransaction: transaction, key, clock: () => now }));
});
after(async () => { if (fixture) await fixture.close(); });

test('cross-worker claim, dispatch and completion fence a one-use exchange', async () => {
  const [left, right] = workers;
  const target = binding();
  const outcomes = await Promise.all(workers.map(service => claim(service, target, { kind: 'exchange' })));
  const winner = outcomes.find(result => result.acquired);
  assert.equal(outcomes.filter(result => result.acquired).length, 1);
  assert.equal(await left.authorizeDispatch({ binding: target, ...winner }), true);
  assert.equal(await right.authorizeDispatch({ binding: target, ...winner }), false);
  now += 10001;
  assert.equal((await claim(right, target, { kind: 'exchange' })).state, 'uncertain');
  assert.equal(await left.authorizeDispatch({ binding: target, ...winner }), false);
  await assert.rejects(transaction(tx => left.completeStage({ binding: target, ...winner, expectedRevision: 1, tx })), { code: 'ATTEMPT_SUPERSEDED' });
});

test('an unstarted expired lease is transferable and conflicting input is fenced', async () => {
  const [left, right] = workers;
  const target = binding();
  const first = await claim(left, target);
  await assert.rejects(claim(right, target, { inputDigest: right.digest(['different proof']) }), { code: 'INPUT_CONFLICT' });
  now += 10001;
  const current = await claim(right, target);
  assert.equal(current.fence, first.fence + 1);
  assert.equal(await left.authorizeDispatch({ binding: target, ...first }), false);
  await transaction(tx => right.completeStage({ binding: target, ...current, expectedRevision: 1, outcome: ref(), tx }));
  assert.equal((await claim(left, target)).state, 'completed');
  await assert.rejects(left.readBoundStatus({ binding: { ...target, browser: ref() } }), { code: 'INVALID_GRANT' });
  assert.equal((await left.readBoundStatus({ binding: target })).state, 'completed');
  await assert.rejects(right.readBoundStatus({ binding: target }), { code: 'AUTH_OVERLOADED' });
});

test('aggregate password, exchange and browser limits hold under concurrent claims', async () => {
  const results = await Promise.allSettled(Array.from({ length: 6 }, (_, index) => claim(workers[index % 2], binding())));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 2);
  assert.ok(results.filter(result => result.status === 'rejected').every(result => result.reason.code === 'AUTH_OVERLOADED'));
  const exchanges = await Promise.allSettled(Array.from({ length: 8 }, (_, index) =>
    claim(workers[index % 2], binding('client-' + (index % 3)), { kind: 'exchange' })));
  assert.equal(exchanges.filter(result => result.status === 'fulfilled').length, 4);
  const browser = ref();
  const attempts = await Promise.allSettled(Array.from({ length: 6 }, (_, index) =>
    workers[index % 2].reserveAttempt({ binding: binding('quota-client', browser), expiresAt: now + 600000 })));
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 4);
  assert.equal(await workers[0].cleanup(), 0);
  now += 1500001;
  assert.ok(await workers[1].cleanup() >= 10);
  assert.equal(await workers[0].cleanup(), 0);
});
