const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const { createDisposableDatabase } = require('./mysqlFixture.cjs');
const security = require('../../netzero-server/src/security/jwtProfile');
// Deliberately no line_account_links table: password login and password change must work before the LINE upgrade is applied.
let database, profiles, service, clock = 1800000000;
before(async () => {
  database = await createDisposableDatabase();
  for (const file of ['01-users.sql', '18-auth_sessions.sql', '19-refresh_tokens.sql']) {
    await database.apply('netzero-server/sql/seed/create/' + file);
  }
  await database.pool.execute("INSERT INTO users (id,email,password,firstName,lastName,role) VALUES (7,'buyer@example.test','test-only-hash','Test','Buyer','user')");
  profiles = {};
  for (const tokenUse of ['access', 'refresh']) {
    const pair = generateKeyPairSync('rsa', { modulusLength: 3072 });
    profiles[tokenUse] = security.createJwtProfile({ issuer: 'urn:netzero:test', audience: tokenUse === 'access' ? 'netzero-api' : 'netzero-refresh',
      tokenUse, verificationKeys: { [tokenUse]: pair.publicKey }, signingKey: { kid: tokenUse, key: pair.privateKey } });
  }
});
beforeEach(async () => {
  clock = 1800000000;
  await database.pool.execute('DELETE FROM refresh_tokens');
  await database.pool.execute('DELETE FROM auth_sessions');
  await database.pool.execute("UPDATE users SET role='user', isActive=1, credential_generation=0 WHERE id=7");
  const { createTransactionRunner } = require('../../netzero-server/src/config/withTransaction');
  service = require('../../netzero-server/src/services/SessionService').createSessionService({
    withTransaction: createTransactionRunner(database.pool), profiles, clock: () => clock
  });
});
after(async () => { if (database) await database.close(); });
const issue = () => service.issue({ user: { userId: 7 }, clientId: 'netzero-public', expectedCredentialGeneration: 0 });
const sessions = async () => (await database.pool.execute('SELECT * FROM auth_sessions ORDER BY id'))[0];

test('login pair renews after access expiry with current actor fields and hashed-only storage', async () => {
  const pair = await issue();
  clock += 931;
  await database.pool.execute("UPDATE users SET role='seller' WHERE id=7");
  const result = await service.rotate({ refreshToken: pair.refreshToken });
  const actor = security.verifyAccessToken({ token: result.accessToken, profile: profiles.access, nowSeconds: clock });
  assert.equal(actor.userId, 7); assert.equal(actor.role, 'seller');
  assert.notEqual(result.refreshToken, pair.refreshToken);
  const [stored] = await database.pool.execute('SELECT * FROM refresh_tokens');
  assert.equal(stored.length, 2);
  assert.equal(JSON.stringify(stored).includes(pair.refreshToken), false);
  assert.equal(stored.every(row => /^[a-f0-9]{64}$/.test(row.token_hash)), true);
});
test('concurrent reuse creates one successor then revokes that session only', async () => {
  const pair = await issue(); const other = await issue();
  const results = await Promise.allSettled([service.rotate({ refreshToken: pair.refreshToken }), service.rotate({ refreshToken: pair.refreshToken })]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'REFRESH_REUSED');
  const successor = results.find(result => result.status === 'fulfilled').value;
  const [tokens] = await database.pool.execute('SELECT * FROM refresh_tokens WHERE session_id=?', [pair.sessionId]);
  assert.equal(tokens.length, 2);
  await assert.rejects(service.rotate({ refreshToken: successor.refreshToken }), error => error.code === 'REAUTHENTICATION_REQUIRED');
  const rotatedOther = await service.rotate({ refreshToken: other.refreshToken });
  assert.equal(rotatedOther.sessionId, other.sessionId);
});
test('thief-first reuse revokes a newer successor even after it was renewed', async () => {
  const original = await issue();
  const stolenSuccessor = await service.rotate({ refreshToken: original.refreshToken });
  const newer = await service.rotate({ refreshToken: stolenSuccessor.refreshToken });
  await assert.rejects(service.rotate({ refreshToken: original.refreshToken }), error => error.code === 'REFRESH_REUSED');
  await assert.rejects(service.rotate({ refreshToken: newer.refreshToken }), error => error.code === 'REAUTHENTICATION_REQUIRED');
});
test('unknown, wrong-client and expired proofs cannot revoke a valid session', async () => {
  const pair = await issue();
  const forged = security.issueRefreshToken({ actor: { userId: 7, email: 'buyer@example.test', role: 'user' },
    session: { id: pair.sessionId, clientId: 'netzero-public', credentialGeneration: 0 }, profile: profiles.refresh, nowSeconds: clock });
  await assert.rejects(service.rotate({ refreshToken: forged }), error => error.code === 'INVALID_GRANT');
  await assert.rejects(service.rotate({ refreshToken: pair.refreshToken, clientProof: { clientId: 'glocal-netzero-session', secret: 'wrong' } }), error => error.code === 'INVALID_CLIENT');
  assert.equal((await sessions())[0].revoked_at, null);
  await service.rotate({ refreshToken: pair.refreshToken });
  clock += 604831;
  await assert.rejects(service.rotate({ refreshToken: pair.refreshToken }), error => error.code === 'INVALID_GRANT');
  assert.equal((await sessions())[0].revoked_at, null);
});
test('logout can revoke a racing successor through consumed proof and is idempotent', async () => {
  const pair = await issue(); const successor = await service.rotate({ refreshToken: pair.refreshToken });
  assert.equal((await service.revoke({ refreshToken: pair.refreshToken })).revocation, 'confirmed');
  assert.equal((await service.revoke({ refreshToken: pair.refreshToken })).revocation, 'confirmed');
  await assert.rejects(service.rotate({ refreshToken: successor.refreshToken }), error => error.code === 'REAUTHENTICATION_REQUIRED');
});
test('logout rejects a different authenticated actor without revoking', async () => {
  const pair = await issue();
  await assert.rejects(service.revoke({ refreshToken: pair.refreshToken, actor: { userId: 8 } }), error => error.code === 'INVALID_GRANT');
  assert.equal((await sessions())[0].revoked_at, null);
});
test('a successor write failure rolls back consumption and leaves the original usable', async () => {
  const pair = await issue();
  const real = require('../../netzero-server/src/models/RefreshToken');
  const failing = require('../../netzero-server/src/services/SessionService').createSessionService({
    withTransaction: require('../../netzero-server/src/config/withTransaction').createTransactionRunner(database.pool),
    profiles, clock: () => clock, refreshTokens: { ...real, async insert() { throw new Error('injected persistence failure'); } }
  });
  await assert.rejects(failing.rotate({ refreshToken: pair.refreshToken }), /injected persistence failure/);
  const [rows] = await database.pool.execute('SELECT * FROM refresh_tokens');
  assert.equal(rows.length, 1); assert.equal(rows[0].consumed_at, null);
  assert.equal((await service.rotate({ refreshToken: pair.refreshToken })).sessionId, pair.sessionId);
});
test('inactive or changed-generation accounts cannot issue or renew', async () => {
  const pair = await issue();
  await database.pool.execute('UPDATE users SET credential_generation=1 WHERE id=7');
  await assert.rejects(issue(), error => error.code === 'REAUTHENTICATION_REQUIRED');
  await assert.rejects(service.rotate({ refreshToken: pair.refreshToken }), error => error.code === 'REAUTHENTICATION_REQUIRED');
  await database.pool.execute('UPDATE users SET isActive=0 WHERE id=7');
  await assert.rejects(issue(), error => error.code === 'ACCOUNT_INACTIVE');
});
test('idle renewal never extends the absolute session lifetime', async () => {
  let pair = await issue();
  for (let index = 0; index < 4; index++) { clock += 6 * 86400; pair = await service.rotate({ refreshToken: pair.refreshToken }); }
  assert.equal(pair.refreshTokenExpiresAt, 1800000000 + 30 * 86400);
  clock = 1800000000 + 30 * 86400;
  await assert.rejects(service.rotate({ refreshToken: pair.refreshToken }), error => error.code === 'INVALID_GRANT' || error.code === 'REAUTHENTICATION_REQUIRED');
});
test('read-only readiness checks real MySQL engine, columns, unique digests and foreign keys', async () => {
  const { verifyAuthReadiness } = require('../../netzero-server/src/config/authReadiness');
  assert.equal((await verifyAuthReadiness({ database: database.pool, features: { localRefresh: true } })).ready, true);
  await database.pool.execute('ALTER TABLE refresh_tokens DROP INDEX uq_refresh_jti');
  try {
    await assert.rejects(verifyAuthReadiness({ database: database.pool, features: { localRefresh: true } }),
      error => error.code === 'AUTH_SCHEMA_NOT_READY');
  } finally { await database.pool.execute('ALTER TABLE refresh_tokens ADD UNIQUE KEY uq_refresh_jti (jti)'); }
});
function localAuth(sessionsOverride = service) {
  return require('../../netzero-server/src/services/AuthService').createAuthService({
    users: require('./mysqlFixture.cjs').bindUsers(database.pool), sessions: sessionsOverride,
    withTransaction: require('../../netzero-server/src/config/withTransaction').createTransactionRunner(database.pool),
    bcryptSaltRounds: 4, isEnabled: () => true
  });
}
test('local registration commits the buyer and persisted pair together without importing roles/client IDs', async () => {
  const pair = await localAuth().register({ data: { email: 'new-buyer@example.test', password: 'local-password',
    firstName: 'New', lastName: 'Buyer', role: 'admin', clientId: 'glocal-netzero-session' } });
  assert.equal(pair.token, pair.accessToken); assert.equal(pair.user.role, 'user');
  const actor = security.verifyAccessToken({ token: pair.accessToken, profile: profiles.access, nowSeconds: clock });
  assert.equal(actor.client_id, 'netzero-public');
  const [stored] = await database.pool.execute('SELECT * FROM refresh_tokens WHERE session_id=?', [pair.sessionId]);
  assert.equal(stored.length, 1);
});
test('failed session persistence rolls registration back without an orphan user', async () => {
  const failing = require('../../netzero-server/src/services/SessionService').createSessionService({
    profiles, clock: () => clock,
    withTransaction: require('../../netzero-server/src/config/withTransaction').createTransactionRunner(database.pool),
    refreshTokens: { ...require('../../netzero-server/src/models/RefreshToken'), async insert() { throw new Error('write failed'); } }
  });
  await assert.rejects(localAuth(failing).register({ data: { email: 'rolled-back@example.test', password: 'local-password', firstName: 'New', lastName: 'Buyer' } }), /write failed/);
  const [rows] = await database.pool.execute('SELECT id FROM users WHERE email=?', ['rolled-back@example.test']);
  assert.equal(rows.length, 0);
});
test('inactive case-equivalent email collision preserves existing local credentials', async () => {
  await database.pool.execute("INSERT INTO users(email,password,firstName,lastName,isActive,role) VALUES ('collision@example.test','existing-hash','Old','Account',0,'seller')");
  await assert.rejects(localAuth().register({ data: { email: 'COLLISION@example.test', password: 'new-password', firstName: 'Other', lastName: 'Account' } }), error => error.code === 'CONFLICT');
  const [rows] = await database.pool.execute('SELECT password,role,isActive FROM users WHERE email=?', ['collision@example.test']);
  assert.equal(rows.length, 1); assert.equal(rows[0].password, 'existing-hash'); assert.equal(rows[0].role, 'seller'); assert.equal(rows[0].isActive, 0);
});
test('fresh local password login returns a pair that renews with no ASEM dependency', async () => {
  const bcrypt = require('../../netzero-server/node_modules/bcryptjs');
  await database.pool.execute('UPDATE users SET password=? WHERE id=7', [await bcrypt.hash('local-password', 4)]);
  const pair = await localAuth().login({ email: 'buyer@example.test', password: 'local-password' });
  clock += 931;
  assert.equal((await service.rotate({ refreshToken: pair.refreshToken })).user.userId, 7);
});
test('password update advances generation and revokes every local renewal session atomically', async () => {
  const bcrypt = require('../../netzero-server/node_modules/bcryptjs');
  await database.pool.execute('UPDATE users SET password=? WHERE id=7', [await bcrypt.hash('old-password', 4)]);
  const first = await issue(), second = await issue();
  const update = require('../../netzero-server/src/services/UserService').createPasswordUpdater({
    users: require('./mysqlFixture.cjs').bindUsers(database.pool),
    withTransaction: require('../../netzero-server/src/config/withTransaction').createTransactionRunner(database.pool),
    bcryptSaltRounds: 4, isEnabled: () => true, clock: () => clock
  });
  await update({ actor: { userId: 7, role: 'user' }, userId: 7, currentPassword: 'old-password', newPassword: 'new-password' });
  for (const pair of [first, second]) await assert.rejects(service.rotate({ refreshToken: pair.refreshToken }), error => error.code === 'REAUTHENTICATION_REQUIRED');
  const [rows] = await database.pool.execute('SELECT password,credential_generation FROM users WHERE id=7');
  assert.equal(rows[0].credential_generation, 1); assert.equal(await bcrypt.compare('new-password', rows[0].password), true);
});
test('revocation write failure rolls the password and generation change back', async () => {
  const bcrypt = require('../../netzero-server/node_modules/bcryptjs');
  const previous = await bcrypt.hash('old-password', 4);
  await database.pool.execute('UPDATE users SET password=? WHERE id=7', [previous]);
  const pair = await issue();
  const update = require('../../netzero-server/src/services/UserService').createPasswordUpdater({
    users: require('./mysqlFixture.cjs').bindUsers(database.pool),
    withTransaction: require('../../netzero-server/src/config/withTransaction').createTransactionRunner(database.pool),
    userSessions: { async revokeForUser() { throw new Error('revocation write failed'); } },
    bcryptSaltRounds: 4, isEnabled: () => true, clock: () => clock
  });
  await assert.rejects(update({ actor: { userId: 7, role: 'user' }, userId: 7, currentPassword: 'old-password', newPassword: 'new-password' }), /revocation write failed/);
  const [rows] = await database.pool.execute('SELECT password,credential_generation FROM users WHERE id=7');
  assert.equal(rows[0].password, previous); assert.equal(rows[0].credential_generation, 0);
  assert.equal((await service.rotate({ refreshToken: pair.refreshToken })).user.userId, 7);
});
test('password proof that becomes stale while hashing cannot overwrite a newer credential', async () => {
  const bcrypt = require('../../netzero-server/node_modules/bcryptjs');
  await database.pool.execute('UPDATE users SET password=? WHERE id=7', [await bcrypt.hash('old-password', 4)]);
  const winningHash = await bcrypt.hash('winning-password', 4);
  const update = require('../../netzero-server/src/services/UserService').createPasswordUpdater({
    users: require('./mysqlFixture.cjs').bindUsers(database.pool),
    withTransaction: require('../../netzero-server/src/config/withTransaction').createTransactionRunner(database.pool),
    bcryptSaltRounds: 4, isEnabled: () => true,
    passwordHasher: { compare: bcrypt.compare, hash: async () => {
      await database.pool.execute('UPDATE users SET password=?,credential_generation=1 WHERE id=7', [winningHash]);
      return bcrypt.hash('stale-password', 4);
    } }
  });
  await assert.rejects(update({ actor: { userId: 7, role: 'user' }, userId: 7, currentPassword: 'old-password', newPassword: 'stale-password' }),
    error => error.code === 'REAUTHENTICATION_REQUIRED');
  const [rows] = await database.pool.execute('SELECT password FROM users WHERE id=7');
  assert.equal(rows[0].password, winningHash);
});

test('cleanup preserves live sessions and retains consumed evidence through its expiry skew', async () => {
  const { cleanupLocalSessions } = require('../../netzero-server/src/services/SessionCleanup');
  const predecessor = await issue();
  const expiry = predecessor.refreshTokenExpiresAt;
  clock += 120;
  const next = await service.rotate({ refreshToken: predecessor.refreshToken });
  assert.equal(await cleanupLocalSessions(database.pool, expiry + 30), 0);
  assert.equal(await cleanupLocalSessions(database.pool, expiry + 31), 1);
  const retained = await sessions();
  assert.equal(retained.length, 1);
  assert.equal(retained[0].id, next.sessionId);
  assert.equal(await cleanupLocalSessions(database.pool, next.refreshTokenExpiresAt + 31), 2);
  assert.equal((await sessions()).length, 0);
  assert.ok(await database.pool.execute('SELECT id FROM users WHERE id=7'));
});

test('recovery with a retired verifier cannot reopen a restored refresh row', async () => {
  const { createTransactionRunner } = require('../../netzero-server/src/config/withTransaction');
  const { createSessionService } = require('../../netzero-server/src/services/SessionService');
  const old = await issue();
  const [[oldSession]] = await database.pool.execute('SELECT * FROM auth_sessions WHERE id=?', [old.sessionId]);
  await service.revoke({ refreshToken: old.refreshToken });
  // Reproduce the one field an old active snapshot would restore, only in the fixture.
  await database.pool.execute('UPDATE auth_sessions SET revoked_at=? WHERE id=?', [oldSession.revoked_at, old.sessionId]);
  const next = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const refresh = security.createJwtProfile({ issuer: 'urn:netzero:test', audience: 'netzero-refresh', tokenUse: 'refresh',
    verificationKeys: { recovered: next.publicKey }, signingKey: { kid: 'recovered', key: next.privateKey } });
  const recovered = createSessionService({ profiles: { access: profiles.access, refresh },
    withTransaction: createTransactionRunner(database.pool), clock: () => clock });
  await assert.rejects(recovered.rotate({ refreshToken: old.refreshToken }), { code: 'INVALID_GRANT' });
  const fresh = await recovered.issue({ user: { userId: 7 }, clientId: 'netzero-public', expectedCredentialGeneration: 0 });
  assert.equal((await recovered.rotate({ refreshToken: fresh.refreshToken })).sessionId, fresh.sessionId);
});
