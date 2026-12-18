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
const bcrypt = require('../../netzero-server/node_modules/bcryptjs');
const express = require('../../netzero-server/node_modules/express');
const http = require('../../netzero-server/node_modules/supertest');
const ref = () => randomBytes(32).toString('base64url');
const proof = { clientId: 'glocal-netzero-session', secret: ref() };
const redirectUri = 'https://glocal.example.test/glocal/bff/v1/callbacks/netzero';
const base = 'https://netzero.example.test/netzero-api';
const tokenIssuer = base;
const browserOrigin = new URL(redirectUri).origin;
const authPath = '/api/v1/auth';
const cookiePath = '/netzero-api' + authPath + '/';
const handoffPath = authPath + '/local-handoff';
let fixture, local, sessions, handoffOptions, app, crossOriginApp;

function mountHandoff(handoff, origin) {
  const app = express();
  app.use(express.json(), express.urlencoded({ extended: false }));
  app.use(authPath, createFederationRouter(() => ({
    handoff, origin, cookiePath, flags: { localHandoff: true }
  })));
  app.use(errorHandler);
  return app;
}

before(async () => {
  fixture = await createDisposableDatabase();
  for (const name of ['01-users', '18-auth_sessions', '19-refresh_tokens', '20-auth_admission', '21-auth_operations',
    '22-identity_links','23-auth_clients','24-handoff_attempts','25-handoff_grants','45-line_account_links']) {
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
  sessions = createSessionService({ profiles, clients, withTransaction });
  handoffOptions = { database: fixture.pool, withTransaction, clients, sessions, tokenIssuer, bcryptRounds: 4 };
  local = createLocalHandoffService({ ...handoffOptions, key: randomBytes(32), externalBase: base });
  const browserLocal = createLocalHandoffService({ ...handoffOptions, key: randomBytes(32), externalBase: browserOrigin + '/netzero-api' });
  app = mountHandoff(browserLocal, browserOrigin);
  crossOriginApp = mountHandoff(local, new URL(base).origin);
});
after(async () => { if (fixture) await fixture.close(); });
function request(mode) {
  const codeVerifier = ref();
  const binding = { clientId: proof.clientId, redirectUri, purpose: 'netzero_local_session', attemptId: ref(),
    state: ref(), nonce: ref(), returnTarget: 'home', codeChallengeMethod: 'S256',
    codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url') };
  return { binding, codeVerifier, prepare: { ...binding, clientProof: proof, mode } };
}
const credentials = { email: 'buyer@example.com', password: 'test-password', firstName: 'Local', lastName: 'Buyer' };

test('local registration creates an independent confidential pair and supports renewal', async () => {
  const { binding, prepare, codeVerifier } = request('register');
  const { preparationId, startUrl } = await local.prepareLocalHandoff(prepare);
  assert.equal(new URL(startUrl).origin, 'https://netzero.example.test');
  const form = await local.start({ preparationId, mode: 'local' });
  await assert.rejects(local.authenticateLocalInteraction({ ...form, browserProof: ref(), credentials, mode: 'register' }), { code: 'CSRF_REJECTED' });
  const completed = await local.authenticateLocalInteraction({ ...form, browserProof: form.cookie, credentials, mode: 'register' });
  const recovered = await local.authenticateLocalInteraction({ ...form, browserProof: form.cookie, credentials, mode: 'register' });
  assert.equal(recovered.location, completed.location);
  await assert.rejects(local.authenticateLocalInteraction({ ...form, browserProof: form.cookie,
    credentials: { ...credentials, firstName: 'Changed' }, mode: 'register' }), { code: 'INPUT_CONFLICT' });
  const code = new URL(completed.location).searchParams.get('code');
  const { clientId, purpose, redirectUri, attemptId, nonce } = binding;
  const input = { clientId, purpose, redirectUri, attemptId, nonce, code, codeVerifier, clientProof: proof };
  await assert.rejects(local.completeHandoff({ ...input, nonce: ref() }), { code: 'INVALID_GRANT' });
  const both = await Promise.allSettled([local.completeHandoff(input), local.completeHandoff(input)]);
  assert.equal(both.filter(result => result.status === 'fulfilled').length, 1);
  const { tokens, identity } = both.find(result => result.status === 'fulfilled').value;
  assert.equal(identity.status, 'unlinked');
  assert.equal(tokens.user.role, 'user');
  await assert.rejects(local.authenticateLocalInteraction({ ...form, browserProof: form.cookie, credentials, mode: 'register' }),
    { code: 'INVALID_GRANT' });
  await assert.rejects(sessions.rotate({ refreshToken: tokens.refreshToken }), { code: 'INVALID_CLIENT' });
  assert.equal((await sessions.rotate({ refreshToken: tokens.refreshToken, clientProof: proof })).sessionId, tokens.sessionId);
});

test('local sign-in issues a fresh grant using the existing password', async () => {
  const { prepare } = request('login');
  const { preparationId } = await local.prepareLocalHandoff(prepare);
  const form = await local.start({ preparationId, mode: 'local' });
  const result = await local.authenticateLocalInteraction({ ...form, browserProof: form.cookie,
    credentials: { email: credentials.email, password: credentials.password }, mode: 'login' });
  assert.match(result.location, /^https:\/\/glocal\.example\.test\//);
});

test('local handoff login refuses a line-only account exactly like a wrong password', async () => {
  const lineOnly = { ...credentials, email: 'line-only@example.com' };
  const signIn = async (password) => {
    const { prepare } = request('login');
    const { preparationId } = await local.prepareLocalHandoff(prepare);
    const form = await local.start({ preparationId, mode: 'local' });
    return local.authenticateLocalInteraction({ ...form, browserProof: form.cookie,
      credentials: { email: lineOnly.email, password }, mode: 'login' });
  };
  const { prepare } = request('register');
  const { preparationId } = await local.prepareLocalHandoff(prepare);
  const form = await local.start({ preparationId, mode: 'local' });
  await local.authenticateLocalInteraction({ ...form, browserProof: form.cookie, credentials: lineOnly, mode: 'register' });
  assert.match((await signIn(lineOnly.password)).location, /^https:\/\/glocal\.example\.test\//);
  const [[{ id }]] = await fixture.pool.execute('SELECT id FROM users WHERE email=?', [lineOnly.email]);
  await fixture.pool.execute(
    'INSERT INTO line_account_links (line_user_id,user_id,is_line_only,credential_generation,linked_at) VALUES (?,?,1,0,1)',
    ['U' + 'a'.repeat(32), id]);
  const countGrants = async () =>
    (await fixture.pool.execute('SELECT COUNT(*) AS grants FROM handoff_grants WHERE user_id=?', [id]))[0][0].grants;
  const before = await countGrants();
  const wrong = await signIn('incorrect-password');
  const refused = await signIn(lineOnly.password);
  assert.equal(wrong.invalidCredentials, true);
  assert.equal(refused.invalidCredentials, true);
  assert.equal(refused.location, undefined);
  assert.deepEqual(Object.keys(refused).sort(), Object.keys(wrong).sort());
  assert.equal(await countGrants(), before);
});

test('local sign-in still works before the LINE link table exists', async () => {
  const { prepare } = request('login');
  const { preparationId } = await local.prepareLocalHandoff(prepare);
  const form = await local.start({ preparationId, mode: 'local' });
  await fixture.pool.query('DROP TABLE line_account_links');
  try {
    const result = await local.authenticateLocalInteraction({ ...form, browserProof: form.cookie,
      credentials: { email: credentials.email, password: credentials.password }, mode: 'login' });
    assert.match(result.location, /^https:\/\/glocal\.example\.test\//);
  } finally {
    await fixture.apply('netzero-server/sql/seed/create/45-line_account_links.sql');
  }
});

async function prepareBrowser(app, mode) {
  const { binding, prepare, codeVerifier } = request(mode);
  const { clientProof, ...body } = prepare;
  const response = await http(app).post(handoffPath + '/prepare')
    .auth(clientProof.clientId, clientProof.secret).send(body).expect(200);
  return { binding, codeVerifier, preparation: response.body.data.preparationId };
}

async function startBrowser(app, preparation) {
  const response = await http(app).post(handoffPath + '/start').set('Origin', browserOrigin)
    .send({ preparation }).expect(200).expect('Cache-Control', 'no-store');
  const { interactionId, inputRevision, csrf } = response.body.data;
  assert.match(interactionId, /^[A-Za-z0-9_-]{43}$/);
  assert.match(csrf, /^[a-f0-9]{64}$/);
  assert.equal(inputRevision, 1);
  assert.deepEqual(response.body, { success: true, data: { interactionId, inputRevision, csrf } });
  const [cookie] = response.headers['set-cookie'];
  assert.match(cookie, /^__Secure-netzero-interaction=[A-Za-z0-9_-]{43};/);
  assert.ok(cookie.includes('Path=' + cookiePath + ';'));
  assert.match(cookie, /; HttpOnly; Secure; SameSite=Lax$/);
  return { cookie: cookie.split(';')[0], proof: response.body.data };
}

test('same-origin JSON registration delivers only a redeemable Glocal callback', async () => {
  const { preparation, binding, codeVerifier } = await prepareBrowser(app, 'register');
  const interaction = await startBrowser(app, preparation);
  const registration = { ...credentials, email: 'browser-buyer@example.com' };
  const response = await http(app).post(handoffPath + '/register').set('Origin', browserOrigin)
    .set('Cookie', interaction.cookie).send({ ...interaction.proof, ...registration })
    .expect(200).expect('Cache-Control', 'no-store');
  const callback = new URL(response.body.data.callbackUrl);
  assert.equal(callback.origin + callback.pathname, redirectUri);
  assert.equal(callback.searchParams.get('state'), binding.state);
  assert.deepEqual(response.body, { success: true, data: { callbackUrl: callback.href } });
  const { clientId, purpose, attemptId, nonce } = binding;
  const exchanged = await http(app).post(authPath + '/sso/complete').auth(proof.clientId, proof.secret)
    .send({ clientId, purpose, redirectUri, attemptId, nonce, code: callback.searchParams.get('code'), codeVerifier })
    .expect(200);
  assert.equal(exchanged.body.data.clientId, clientId);
  assert.equal(exchanged.body.data.profile.email, registration.email);
  assert.equal(exchanged.body.data.identity.status, 'unlinked');
});

test('JSON sign-in requires origin and cookie proof and rotates a rejected form revision', async () => {
  const { preparation } = await prepareBrowser(app, 'login');
  await http(app).post(handoffPath + '/start').send({ preparation }).expect(403);
  await http(app).post(handoffPath + '/start').set('Origin', browserOrigin).type('form').send({ preparation }).expect(400);
  const interaction = await startBrowser(app, preparation);
  const login = { email: credentials.email, password: credentials.password };
  const body = { ...interaction.proof, ...login };
  const submit = () => http(app).post(handoffPath + '/login').set('Origin', browserOrigin).set('Cookie', interaction.cookie);
  await submit().set('Origin', 'https://foreign.example.test').send(body).expect(403);
  await http(app).post(handoffPath + '/login').set('Origin', browserOrigin).send(body).expect(401);
  await submit().send({ ...body, csrf: '0'.repeat(64) }).expect(403);
  const rejected = await submit().send({ ...body, password: 'incorrect' }).expect(401);
  assert.equal(rejected.body.success, false);
  assert.equal(rejected.body.error.code, 'INVALID_CREDENTIALS');
  assert.deepEqual(rejected.body.data, { ...interaction.proof, inputRevision: 2 });
  await submit().send(body).expect(409);
  const accepted = await submit().send({ ...rejected.body.data, ...login }).expect(200);
  assert.equal(new URL(accepted.body.data.callbackUrl).origin, browserOrigin);
});

test('JSON cannot consume a hosted-only preparation or submit a hosted-only interaction', async () => {
  const issuerOrigin = new URL(base).origin;
  const { preparation } = await prepareBrowser(crossOriginApp, 'login');
  await http(crossOriginApp).post(handoffPath + '/start').set('Origin', issuerOrigin).send({ preparation }).expect(401);
  const hosted = await http(crossOriginApp).get(handoffPath + '/start').query({ preparation })
    .type('json').send({})
    .expect(200).expect('Content-Type', /html/);
  assert.match(hosted.text, /Sign in to NetZero/);
  const csrf = hosted.text.match(/name="csrf" value="([a-f0-9]{64})"/)[1];
  const interactionId = hosted.text.match(/name="interactionId" value="([A-Za-z0-9_-]{43})"/)[1];
  const cookie = hosted.headers['set-cookie'][0].split(';')[0];
  const submit = () => http(crossOriginApp).post(handoffPath + '/login').set('Origin', issuerOrigin).set('Cookie', cookie);
  const login = { interactionId, inputRevision: 1, csrf, email: credentials.email, password: credentials.password };
  await submit().send(login).expect(401);
  const accepted = await submit().type('form').set('Accept', 'application/json').send(login).expect(200);
  assert.equal(new URL(accepted.body.location).origin, browserOrigin);
});

test('a repeated JSON submit can recover the same callback while the password check runs once', { timeout: 10000 }, async () => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let comparisonCount = 0;
  const passwordHasher = {
    async compare(password, passwordHash) {
      comparisonCount += 1;
      entered.resolve();
      await release.promise;
      return bcrypt.compare(password, passwordHash);
    }
  };
  const handoff = createLocalHandoffService({ ...handoffOptions, passwordHasher,
    key: randomBytes(32), externalBase: browserOrigin + '/netzero-api' });
  const concurrentApp = mountHandoff(handoff, browserOrigin);
  const { preparation } = await prepareBrowser(concurrentApp, 'login');
  const interaction = await startBrowser(concurrentApp, preparation);
  const login = { email: credentials.email, password: credentials.password };
  const submit = () => http(concurrentApp).post(handoffPath + '/login')
    .set('Origin', browserOrigin).set('Cookie', interaction.cookie).send({ ...interaction.proof, ...login });
  const first = submit().then(response => response);
  try {
    await Promise.race([entered.promise, first.then(() => { throw new Error('First request ended before password check'); })]);
    const pending = await submit().expect(202).expect('Retry-After', '1');
    assert.equal(pending.body.data.state, 'processing');
    assert.match(pending.body.data.operationId, /^[A-Za-z0-9_-]{43}$/);
  } finally {
    release.resolve();
  }
  const completed = await first;
  assert.equal(completed.status, 200);
  const recovered = await submit().expect(200);
  assert.deepEqual(recovered.body, completed.body);
  assert.equal(comparisonCount, 1);
});
