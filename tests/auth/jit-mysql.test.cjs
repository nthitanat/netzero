const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, createHash, generateKeyPairSync } = require('node:crypto');
const { createDisposableDatabase } = require('./mysqlFixture.cjs');
const { createTransactionRunner } = require('../../netzero-server/src/config/withTransaction');
const { createLocalHandoffService } = require('../../netzero-server/src/services/LocalHandoffService');
const { createAuthClients } = require('../../netzero-server/src/models/AuthClient');
const { createSessionService } = require('../../netzero-server/src/services/SessionService');
const { createJwtProfile } = require('../../netzero-server/src/security/jwtProfile');
const { createFederationRouter } = require('../../netzero-server/src/routes/federationRoutes');
const { errorHandler } = require('../../netzero-server/src/middleware/errorHandler');
const express = require('../../netzero-server/node_modules/express');
const http = require('../../netzero-server/node_modules/supertest');
const ref = () => randomBytes(32).toString('base64url');
const proof = { clientId: 'glocal-netzero-session', secret: ref() };
const redirectUri = 'https://glocal.example.test/glocal/bff/v1/callbacks/netzero';
const origin = new URL(redirectUri).origin;
const base = origin + '/netzero-api';
const tokenIssuer = base;
const authPath = '/api/v1/auth';
const asemPath = authPath + '/sso/asem';
const cookiePath = '/netzero-api' + authPath + '/';
const standaloneCallback = origin + '/netzero/';
const liffCallback = origin + '/netzero/liff/';
const { createAsemLoginService } = require('../../netzero-server/src/services/AsemLoginService');
const { createVerifierCipher } = require('../../netzero-server/src/security/verifierCipher');
const { createAsemBreaker } = require('../../netzero-server/src/services/AsemBreaker');
const { verifyAuthReadiness } = require('../../netzero-server/src/config/authReadiness');
let fixture, local, sso, subject, provider, exchanges = 0, transactions, blockHash, app, liffLocal, liffSso, liffApp;

before(async () => {
  fixture = await createDisposableDatabase();
  for (const name of ['01-users', '18-auth_sessions', '19-refresh_tokens', '20-auth_admission', '21-auth_operations',
    '22-identity_links','23-auth_clients','24-handoff_attempts','25-handoff_grants','26-sso_attempts','27-asem_provider_health','45-line_account_links']) {
    await fixture.apply('netzero-server/sql/seed/create/' + name + '.sql');
  }
  await fixture.pool.execute('INSERT INTO auth_clients (client_id,secret_hash,redirect_uri) VALUES (?,?,?)',
    [proof.clientId, createHash('sha256').update(proof.secret).digest('hex'), redirectUri]);
  const profiles = {};
  for (const use of ['access','refresh']) {
    const keys = generateKeyPairSync('rsa', { modulusLength: 3072 });
    profiles[use] = createJwtProfile({ issuer: tokenIssuer, audience: 'netzero-' + (use === 'access' ? 'api' : 'refresh'),
      tokenUse: use, verificationKeys: { [use]: keys.publicKey }, signingKey: { kid: use, key: keys.privateKey } });
  }
  const withTransaction = createTransactionRunner(fixture.pool);
  const clients = createAuthClients(fixture.pool);
  transactions = withTransaction;
  const sessions = createSessionService({ profiles, clients, withTransaction });
  local = createLocalHandoffService({ database: fixture.pool, withTransaction, clients, sessions, standaloneCallback,
    key: randomBytes(32), externalBase: base, tokenIssuer, bcryptRounds: 4 });
  subject = { issuer: 'https://asem.example.test/sso', subject: ref(), email: 'person@example.com',
    firstName: 'First', lastName: 'Person', authenticatedAt: Math.floor(Date.now()/1000) };
  provider = {
    authorize: ({ state, silent }) => 'https://asem.example.test/authorize?' +
      new URLSearchParams(silent ? { state, prompt: 'none' } : { state }),
    exchange: async () => { exchanges += 1; return subject; }
  };
  sso = createAsemLoginService({ database: fixture.pool, withTransaction, handoff: local,
    provider, cipher: createVerifierCipher(randomBytes(32)), breaker: createAsemBreaker({ withTransaction }), bcryptRounds: 4,
    passwordHasher: { ...require('../../netzero-server/node_modules/bcryptjs'), async hash(value, rounds) {
      if (blockHash) await blockHash();
      return require('../../netzero-server/node_modules/bcryptjs').hash(value, rounds);
    } } });
  const mount = (handoff, ssoService) => {
    const mounted = express();
    mounted.use(express.json(), express.urlencoded({ extended: false }));
    mounted.use(authPath, createFederationRouter(() => ({
      handoff, sso: ssoService, origin, cookiePath, flags: { localHandoff: true, asemSso: true }
    })));
    mounted.use(errorHandler);
    return mounted;
  };
  app = mount(local, sso);
  // The same database with the LIFF return configured, as federation.js builds it.
  liffLocal = createLocalHandoffService({ database: fixture.pool, withTransaction, clients, sessions,
    standaloneCallback, liffCallback, key: randomBytes(32), externalBase: base, tokenIssuer, bcryptRounds: 4 });
  liffSso = createAsemLoginService({ database: fixture.pool, withTransaction, handoff: liffLocal,
    provider, cipher: createVerifierCipher(randomBytes(32)), breaker: createAsemBreaker({ withTransaction }),
    bcryptRounds: 4 });
  liffApp = mount(liffLocal, liffSso);
  assert.equal((await verifyAuthReadiness({ database: fixture.pool, features: {
    localRefresh: true, localHandoff: true, asemSso: true } })).ready, true);
});
after(async () => { if (fixture) await fixture.close(); });
function request(mode) {
  const codeVerifier = ref();
  const binding = { clientId: proof.clientId, redirectUri, purpose: 'netzero_asem_session', attemptId: ref(),
    state: ref(), nonce: ref(), returnTarget: 'home', codeChallengeMethod: 'S256',
    codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url') };
  return { binding, codeVerifier, prepare: { ...binding, clientProof: proof, mode } };
}

async function start() {
  const input = request('asem');
  const { preparationId } = await local.prepareLocalHandoff(input.prepare);
  const started = await sso.startAsemLogin({ preparationId });
  const state = new URL(started.location).searchParams.get('state');
  return { input, cookie: started.cookie, callback: { browserProof: started.cookie, state, code: ref() } };
}
async function redeem(journey, result) {
  const { clientId, purpose, redirectUri, attemptId, nonce } = journey.input.binding;
  return local.completeHandoff({ clientProof: proof, clientId, purpose, redirectUri, attemptId, nonce,
    code: new URL(result.location).searchParams.get('code'), codeVerifier: journey.input.codeVerifier });
}

test('concurrent enrollment provisions one buyer, and repeat sign-in returns its identity', async () => {
  const journeys = await Promise.all([start(), start()]);
  const forms = await Promise.all(journeys.map(journey => sso.completeAsemCallback(journey.callback)));
  const outputs = await Promise.all(journeys.map((journey, index) => sso.submitEnrollment({ ...forms[index],
    browserProof: journey.cookie, credentials: { password: 'unique-password', firstName: 'First', lastName: 'Person' } })));
  const first = await redeem(journeys[0], outputs[0]);
  const second = await redeem(journeys[1], outputs[1]);
  assert.equal(first.localUserId, second.localUserId);
  assert.equal(first.tokens.user.role, 'user');
  const [[{ users }]] = await fixture.pool.execute('SELECT COUNT(*) AS users FROM users');
  assert.equal(users, 1);
  const repeat = await start();
  assert.equal((await redeem(repeat, await sso.completeAsemCallback(repeat.callback))).localUserId, first.localUserId);
});

test('an email collision requires the local password and explicit confirmation', async () => {
  const [[account]] = await fixture.pool.execute('SELECT id,password FROM users LIMIT 1');
  await fixture.pool.execute('INSERT INTO users (email,password,firstName,lastName,role) VALUES (?,?,?,?,?)',
    ['LinkCase@example.com', account.password, 'Linked', 'Person', 'seller']);
  subject = { ...subject, subject: ref(), email: 'linkcase@example.com' };
  const journey = await start();
  const form = await sso.completeAsemCallback(journey.callback);
  assert.equal(form.mode, 'link');
  const input = { ...form, browserProof: journey.cookie, credentials: { password: 'unique-password' } };
  await assert.rejects(sso.linkExistingAccount(input), { code: 'INVALID_REQUEST' });
  const wrong = await sso.linkExistingAccount({ ...input, confirmed: true, credentials: { password: 'wrong' } });
  assert.equal(wrong.invalidCredentials, true);
  const link = await sso.linkExistingAccount({ ...input, inputRevision: wrong.inputRevision, confirmed: true });
  assert.equal((await redeem(journey, link)).tokens.user.role, 'seller');
});

test('a racing provider callback dispatches once and availability recovery has one shared probe', async () => {
  const journey = await start();
  const previous = exchanges;
  const results = await Promise.allSettled([sso.completeAsemCallback(journey.callback), sso.completeAsemCallback(journey.callback)]);
  assert.equal(exchanges, previous + 1);
  assert.ok(results.some(result => result.value?.location));
  let now = Date.now();
  const breaker = createAsemBreaker({ withTransaction: transactions, clock: () => now });
  for (let i = 0; i < 6; i += 1) await breaker.record(await breaker.permit(), false);
  for (let i = 0; i < 5; i += 1) await breaker.record(await breaker.permit(), true);
  await assert.rejects(breaker.permit(), { code: 'PROVIDER_UNAVAILABLE' });
  now += 30001;
  const probes = await Promise.allSettled([breaker.permit(), breaker.permit()]);
  const ticket = probes.find(result => result.status === 'fulfilled').value;
  assert.ok(ticket.probe);
  assert.equal(probes.filter(result => result.status === 'fulfilled').length, 1);
  await breaker.record(ticket, false);
  assert.equal((await breaker.permit()).probe, undefined);
});

test('a committed onboarding view recovers and an edited form fences the older hash', async () => {
  subject = { ...subject, subject: ref(), email: 'revision@example.com' };
  const journey = await start();
  const form = await sso.completeAsemCallback(journey.callback);
  const previous = exchanges;
  assert.equal((await sso.completeAsemCallback(journey.callback)).interactionId, form.interactionId);
  assert.equal(exchanges, previous);
  let started, release;
  const running = new Promise(resolve => { started = resolve; });
  const paused = new Promise(resolve => { release = resolve; });
  blockHash = async () => { started(); await paused; };
  const input = { ...form, browserProof: journey.cookie,
    credentials: { password: 'first-test-password', firstName: 'First', lastName: 'Person' } };
  const stale = sso.submitEnrollment(input);
  try {
    await running;
    const updated = await sso.reviseOnboarding(input);
    release();
    await assert.rejects(stale, { code: 'ATTEMPT_SUPERSEDED' });
    blockHash = null;
    const changed = { ...input, inputRevision: updated.inputRevision, credentials: { ...input.credentials, firstName: 'Edited' } };
    const output = await sso.submitEnrollment(changed);
    assert.equal((await sso.submitEnrollment(changed)).location, output.location);
    assert.equal((await redeem(journey, output)).tokens.user.firstName, 'Edited');
  } finally { blockHash = null; release(); }
});

function json(route, cookie) {
  const request = http(app).post(asemPath + route).set('Origin', origin).set('Accept', 'application/json');
  return cookie ? request.set('Cookie', cookie) : request;
}

async function startBrowser() {
  const input = request('asem');
  const { preparationId: preparation } = await local.prepareLocalHandoff(input.prepare);
  const started = await json('/start').send({ preparation }).expect(200).expect('Cache-Control', 'no-store');
  const authorize = new URL(started.body.data.authorizeUrl);
  assert.equal(authorize.searchParams.get('prompt'), 'none');
  assert.deepEqual(started.body, { success: true, data: { authorizeUrl: authorize.href } });
  const [cookie] = started.headers['set-cookie'];
  assert.ok(cookie.includes('Path=' + cookiePath + ';'));
  assert.match(cookie, /; HttpOnly; Secure; SameSite=Lax$/);
  return { input, cookie: cookie.split(';')[0], callback: { state: authorize.searchParams.get('state'), code: ref() } };
}

function interactionProof({ interactionId, inputRevision, csrf }) {
  assert.match(interactionId, /^[A-Za-z0-9_-]{43}$/);
  assert.match(csrf, /^[a-f0-9]{64}$/);
  return { interactionId, inputRevision, csrf };
}

test('Glocal JSON ASEM onboarding enrolls a buyer and linked return skips the form', async () => {
  subject = { ...subject, subject: ref(), email: 'browser-enrollment@example.com' };
  const journey = await startBrowser();
  await json('/callback', journey.cookie).set('Origin', 'https://foreign.example.test').send(journey.callback).expect(403);
  await json('/callback').send(journey.callback).expect(401);
  const opened = await json('/callback', journey.cookie).send(journey.callback).expect(200);
  const form = opened.body.data;
  assert.deepEqual(form, { ...interactionProof(form), mode: 'enroll',
    identity: { email: subject.email, firstName: subject.firstName, lastName: subject.lastName } });
  const enrollment = { firstName: 'Browser', lastName: 'Buyer', password: 'fixture-password' };
  await json('/enroll', journey.cookie).send({ ...interactionProof(form), ...enrollment, csrf: '0'.repeat(64) }).expect(403);
  const revised = await json('/revise', journey.cookie).send(interactionProof(form)).expect(200);
  assert.deepEqual(revised.body.data, { ...form, inputRevision: form.inputRevision + 1 });
  await json('/enroll', journey.cookie).send({ ...interactionProof(form), ...enrollment }).expect(409);
  const enrolled = await json('/enroll', journey.cookie).send({ ...interactionProof(revised.body.data), ...enrollment }).expect(200);
  const { callbackUrl } = enrolled.body.data;
  assert.deepEqual(enrolled.body, { success: true, data: { callbackUrl } });
  const buyer = await redeem(journey, { location: callbackUrl });
  assert.equal(buyer.tokens.user.firstName, 'Browser');
  assert.equal(buyer.identity.subject, subject.subject);
  const repeat = await startBrowser();
  const completed = await json('/callback', repeat.cookie).send(repeat.callback).expect(200);
  assert.equal((await redeem(repeat, { location: completed.body.data.callbackUrl })).localUserId, buyer.localUserId);
});

test('Glocal JSON account linking requires confirmation and rotates the rejected form revision', async () => {
  const [[account]] = await fixture.pool.execute('SELECT password FROM users WHERE email=?', ['person@example.com']);
  subject = { ...subject, subject: ref(), email: 'browser-link@example.com' };
  await fixture.pool.execute('INSERT INTO users (email,password,firstName,lastName,role) VALUES (?,?,?,?,?)',
    [subject.email, account.password, 'Browser', 'Seller', 'seller']);
  const journey = await startBrowser();
  const opened = await json('/callback', journey.cookie).send(journey.callback).expect(200);
  const form = opened.body.data;
  assert.equal(form.mode, 'link');
  const body = { ...interactionProof(form), password: 'unique-password' };
  await json('/link', journey.cookie).send(body).expect(400);
  const wrong = await json('/link', journey.cookie).send({ ...body, confirm: 'yes', password: 'wrong' }).expect(401);
  assert.deepEqual(wrong.body, { success: false, error: { code: 'INVALID_CREDENTIALS' },
    data: { ...form, inputRevision: form.inputRevision + 1 } });
  const result = await json('/link', journey.cookie)
    .send({ ...interactionProof(wrong.body.data), password: body.password, confirm: 'yes' }).expect(200);
  assert.equal((await redeem(journey, { location: result.body.data.callbackUrl })).tokens.user.role, 'seller');
});

test('standalone ASEM navigation keeps its hosted onboarding and rejects Glocal JSON routes', async () => {
  subject = { ...subject, subject: ref(), email: 'standalone-enrollment@example.com' };
  const { binding } = request('asem');
  const { attemptId, state, nonce, codeChallenge, codeChallengeMethod } = binding;
  const browser = { attemptId, state, nonce, codeChallenge, codeChallengeMethod, returnTarget: 'netzero-market' };
  await json('/start').send(browser).expect(400);
  const started = await http(app).get(asemPath + '/start').query(browser).expect(303);
  const authorize = new URL(started.headers.location);
  assert.equal(authorize.searchParams.has('prompt'), false);
  const callback = { state: authorize.searchParams.get('state'), code: ref() };
  const cookie = started.headers['set-cookie'][0].split(';')[0];
  await json('/callback', cookie).send(callback).expect(401);
  const hosted = await http(app).get(asemPath + '/callback').query(callback).set('Cookie', cookie)
    .expect(200).expect('Content-Type', /html/);
  assert.match(hosted.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.match(hosted.text, /Set up your NetZero account/);
  const csrf = hosted.text.match(/name="csrf" value="([a-f0-9]{64})"/)[1];
  const interactionId = hosted.text.match(/name="interactionId" value="([A-Za-z0-9_-]{43})"/)[1];
  const browserProof = { csrf, interactionId, inputRevision: 1 };
  const credentials = { firstName: 'Standalone', lastName: 'Buyer', password: 'fixture-password' };
  await json('/revise', cookie).send(browserProof).expect(401);
  await json('/enroll', cookie).send({ ...browserProof, ...credentials }).expect(401);
  const accepted = await json('/enroll', cookie).type('form').send({ ...browserProof, ...credentials }).expect(200);
  const destination = new URL(accepted.body.location);
  assert.equal(destination.origin + destination.pathname, standaloneCallback);
  assert.match(destination.hash, /^#\/auth\/asem-complete\?/);
});

function publicJourney(returnTarget) {
  const codeVerifier = ref();
  return { codeVerifier, binding: { attemptId: ref(), state: ref(), nonce: ref(), codeChallengeMethod: 'S256',
    codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url'), returnTarget } };
}
// Starts the public ASEM flow on the given services and returns the callback the browser lands on.
async function publicLanding(service, { binding }) {
  subject = { ...subject, subject: ref(), email: 'liff-' + ref().slice(0, 12).toLowerCase() + '@example.com' };
  const started = await service.startAsemLogin({ binding });
  const state = new URL(started.location).searchParams.get('state');
  const form = await service.completeAsemCallback({ browserProof: started.cookie, state, code: ref() });
  const result = await service.submitEnrollment({ ...form, browserProof: started.cookie,
    credentials: { password: 'unique-password', firstName: 'Liff', lastName: 'Buyer' } });
  return new URL(result.location);
}
const publicComplete = (service, journey, overrides = {}) => service.completeHandoff({
  clientId: 'netzero-public', purpose: 'netzero_asem_session', redirectUri: liffCallback,
  attemptId: journey.binding.attemptId, nonce: journey.binding.nonce, codeVerifier: journey.codeVerifier,
  publicOrigin: origin, ...overrides });

test('liff-link return lands on /liff/ with #/auth/asem-complete', async () => {
  const journey = publicJourney('liff-link');
  const landing = await publicLanding(liffSso, journey);
  assert.equal(landing.origin + landing.pathname, liffCallback);
  assert.match(landing.hash, /^#\/auth\/asem-complete\?/);
  const params = new URLSearchParams(landing.hash.split('?')[1]);
  assert.equal(params.get('state'), journey.binding.state);
  assert.match(params.get('code'), /^[A-Za-z0-9_-]{43}$/);
  const [[stored]] = await fixture.pool.execute(
    'SELECT return_target, redirect_uri FROM handoff_attempts WHERE client_attempt=?', [journey.binding.attemptId]);
  assert.equal(stored.return_target, 'liff-link');
  assert.equal(String(stored.redirect_uri), liffCallback);
  // The existing targets still land on the standalone app.
  const home = await publicLanding(liffSso, publicJourney('home'));
  assert.equal(home.origin + home.pathname, standaloneCallback);
});

test('liff-link refused when no LIFF callback is configured', async () => {
  const journey = publicJourney('liff-link');
  await assert.rejects(async () => local.startPublic({ binding: journey.binding, browserProof: ref(),
    tx: fixture.pool }), { code: 'INVALID_REQUEST' });
  const { attemptId, state, nonce, codeChallenge, codeChallengeMethod, returnTarget } = journey.binding;
  const query = { attemptId, state, nonce, codeChallenge, codeChallengeMethod, returnTarget };
  const refused = await http(app).get(asemPath + '/start').query(query).expect(400);
  assert.equal(refused.body.code, 'INVALID_REQUEST');
  await http(liffApp).get(asemPath + '/start').query(query).expect(303);
  const glocal = request('asem');
  await assert.rejects(liffLocal.prepareLocalHandoff({ ...glocal.prepare,
    returnTarget: 'liff-link' }), { code: 'INVALID_REQUEST' });
});

test('completion with the LIFF callback issues a netzero-public session', async () => {
  const journey = publicJourney('liff-link');
  const landing = await publicLanding(liffSso, journey);
  const code = new URLSearchParams(landing.hash.split('?')[1]).get('code');
  const tokens = await publicComplete(liffLocal, journey, { code });
  const claims = JSON.parse(Buffer.from(tokens.accessToken.split('.')[1], 'base64url'));
  assert.equal(claims.client_id, 'netzero-public');
  assert.equal(tokens.user.role, 'user');
  await assert.rejects(publicComplete(liffLocal, journey, { code }), { code: 'INVALID_GRANT' });
});

test('an attempt started for one callback cannot be completed with the other', async () => {
  const liff = publicJourney('liff-link');
  const liffCode = new URLSearchParams((await publicLanding(liffSso, liff)).hash.split('?')[1]).get('code');
  const standalone = publicJourney('home');
  const standaloneCode = new URLSearchParams((await publicLanding(liffSso, standalone)).hash.split('?')[1]).get('code');
  await assert.rejects(publicComplete(liffLocal, liff, { code: liffCode, redirectUri: standaloneCallback }),
    { code: 'INVALID_GRANT' });
  await assert.rejects(publicComplete(liffLocal, standalone, { code: standaloneCode }),
    { code: 'INVALID_GRANT' });
  // Neither refusal spent the code: each completes against the callback it was started for.
  assert.ok((await publicComplete(liffLocal, liff, { code: liffCode })).accessToken);
  assert.ok((await publicComplete(liffLocal, standalone, { code: standaloneCode, redirectUri: standaloneCallback })).accessToken);
});

test('an unknown callback is still refused', async () => {
  const journey = publicJourney('liff-link');
  const code = new URLSearchParams((await publicLanding(liffSso, journey)).hash.split('?')[1]).get('code');
  const foreign = 'https://evil.example.test/netzero/liff/';
  await assert.rejects(publicComplete(liffLocal, journey, { code, redirectUri: foreign,
    publicOrigin: 'https://evil.example.test' }), { code: 'INVALID_CLIENT' });
  await assert.rejects(publicComplete(liffLocal, journey, { code, publicOrigin: 'https://evil.example.test' }),
    { code: 'INVALID_CLIENT' });
  await assert.rejects(publicComplete(local, journey, { code }), { code: 'INVALID_CLIENT' });
  assert.ok((await publicComplete(liffLocal, journey, { code })).accessToken);
});
