const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateKeyPairSync } = require('node:crypto');
const { createDisposableDatabase } = require('./mysqlFixture.cjs');
const express = require('../../netzero-server/node_modules/express');
const request = require('../../netzero-server/node_modules/supertest');
const jwt = require('../../netzero-server/node_modules/jsonwebtoken');
const base = '/api/v1/auth';
let fixture, keyDir, app, chat, accessPrivate, database;
before(async () => {
  fixture = await createDisposableDatabase();
  for (const file of ['01-users.sql', '18-auth_sessions.sql', '19-refresh_tokens.sql', '45-line_account_links.sql']) {
    await fixture.apply('netzero-server/sql/seed/create/' + file);
  }
  const { host, port, user, password } = fixture.options;
  Object.assign(process.env, { NODE_ENV: 'test', DB_HOST: host, DB_PORT: String(port),
    DB_USER: user, DB_NAME: fixture.name, DB_PASSWORD: password,
    JWT_ISSUER: 'urn:netzero:test', LOCAL_REFRESH_ENABLED: 'true', BCRYPT_SALT_ROUNDS: '4' });
  keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'netzero-http-test-'));
  for (const use of ['ACCESS', 'REFRESH']) {
    const pair = generateKeyPairSync('rsa', { modulusLength: 3072 });
    const kid = use.toLowerCase() + '-1';
    const privateFile = path.join(keyDir, kid + '.pem');
    const verifyFile = path.join(keyDir, kid + '.json');
    fs.writeFileSync(privateFile, pair.privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
    fs.writeFileSync(verifyFile, JSON.stringify([{ kid, pem: pair.publicKey.export({ format: 'pem', type: 'spki' }) }]));
    process.env['JWT_' + use + '_KID'] = kid;
    process.env['JWT_' + use + '_PRIVATE_KEY_FILE'] = privateFile;
    process.env['JWT_' + use + '_VERIFY_KEYS_FILE'] = verifyFile;
    if (use === 'ACCESS') accessPrivate = pair.privateKey;
  }
  database = require('../../netzero-server/src/config/database');
  app = express();
  app.use(base, require('../../netzero-server/src/middleware/authTransport').noStore);
  app.use(express.json());
  app.use(base, require('../../netzero-server/src/routes/authRoutes'));
  app.use(require('../../netzero-server/src/middleware/errorHandler').errorHandler);
  chat = express();
  chat.get('/protected', require('../../netzero-chat-server/src/middleware/auth').authenticateToken,
    (req, res) => res.json({ id: req.user.userId, role: req.user.role }));
});
after(async () => {
  if (database) await database.closePool();
  if (fixture) await fixture.close();
  if (keyDir) fs.rmSync(keyDir, { recursive: true, force: true });
});
async function register(email) {
  const response = await request(app).post(base + '/register').send({
    email, password: 'fixture-password', firstName: 'Test', lastName: 'Buyer'
  }).expect(201);
  return response.body.data;
}
test('expired access renews through HTTP and the same pair verifies in main and chat', async () => {
  const initial = await register('lifecycle@example.com');
  const now = Math.floor(Date.now() / 1000);
  const expired = jwt.sign({ ...jwt.decode(initial.accessToken), iat: now - 1000, nbf: now - 1000, exp: now - 100 },
    accessPrivate, { algorithm: 'RS256', header: { typ: 'at+jwt', kid: 'access-1' } });
  await request(app).get(base + '/verify').set('Authorization', 'Bearer ' + expired).expect(403);
  const replacement = await request(app).post(base + '/refresh').set('Authorization', 'Bearer ' + expired)
    .send({ refreshToken: initial.refreshToken }).expect(200);
  assert.equal(replacement.headers['cache-control'], 'no-store');
  const next = replacement.body.data;
  await request(app).get(base + '/verify').set('Authorization', 'Bearer ' + next.accessToken).expect(200);
  await request(chat).get('/protected').set('Authorization', 'Bearer ' + next.accessToken).expect(200, { id: initial.user.id, role: 'user' });
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await request(app).post(base + '/logout').send({ refreshToken: initial.refreshToken }).expect(200);
    assert.equal(response.body.data.revocation, 'confirmed');
  }
  await request(app).post(base + '/refresh').send({ refreshToken: next.refreshToken }).expect(401);
});
test('a mismatched authenticated actor cannot revoke another account with a presented proof', async () => {
  const first = await register('first@example.com');
  const second = await register('second@example.com');
  await request(app).post(base + '/logout').set('Authorization', 'Bearer ' + second.accessToken)
    .send({ refreshToken: first.refreshToken }).expect(401);
  await request(app).post(base + '/refresh').send({ refreshToken: first.refreshToken }).expect(200);
});
test('malformed JSON is covered by authentication response cache rules', async () => {
  const response = await request(app).post(base + '/refresh').type('json').send('{').expect(400);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers.pragma, 'no-cache');
});
