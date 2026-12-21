const { generateKeyPairSync } = require('node:crypto');
const express = require('express');
const request = require('supertest');
const { createJwtProfile, issueAccessToken, verifyAccessToken } = require('../security/jwtProfile');
const { errorHandler } = require('./errorHandler');
const { createClientScope } = require('./clientScope');
const { authenticateToken } = require('./auth');

const NOW = Math.floor(Date.now() / 1000);
const BASE = '/api/v1';
let profile;
let otherProfile;

function accessProfile() {
  const pair = generateKeyPairSync('rsa', { modulusLength: 3072 });
  return createJwtProfile({
    issuer: 'urn:netzero:test',
    audience: 'netzero-api',
    tokenUse: 'access',
    verificationKeys: { access: pair.publicKey },
    signingKey: { kid: 'access', key: pair.privateKey }
  });
}

function tokenFor(clientId, signer = profile) {
  return issueAccessToken({
    actor: { userId: 7, email: 'buyer@example.test', role: 'user' },
    session: { id: Buffer.alloc(32, 1).toString('base64url'), clientId, credentialGeneration: 0 },
    profile: signer,
    nowSeconds: NOW
  });
}

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

beforeAll(() => {
  profile = accessProfile();
  otherProfile = accessProfile();
});

function appWith(options = {}) {
  const handler = jest.fn((req, res) => res.json({ reached: true }));
  const verifyAccess = options.verifyAccess || ((token) => verifyAccessToken({ token, profile }));
  const app = express();
  app.use(createClientScope({ base: BASE, verifyAccess }));
  app.all('*', handler);
  app.use(errorHandler);
  return { app, handler };
}

test('no token passes through', async () => {
  const { app, handler } = appWith();
  await request(app).get(`${BASE}/users`).expect(200);
  expect(handler).toHaveBeenCalledTimes(1);
});

test('invalid or forged token passes through', async () => {
  const { app, handler } = appWith();
  const forged = tokenFor('netzero-line-liff', otherProfile);
  await request(app).get(`${BASE}/users`).set('Authorization', `Bearer ${forged}`).expect(200);
  await request(app).get(`${BASE}/users`).set('Authorization', 'Bearer not-a-token').expect(200);
  await request(app).get(`${BASE}/users`).set('Authorization', 'Basic abc').expect(200);
  expect(handler).toHaveBeenCalledTimes(3);
});

test('over-long authorization header is refused by route authentication, not left unscoped', () => {
  // A valid LINE token followed by junk: neither the scope nor the route reads a token from it.
  const verifyAccess = jest.fn((token) => verifyAccessToken({ token, profile }));
  const req = {
    method: 'GET',
    path: `${BASE}/users`,
    headers: { authorization: `Bearer ${tokenFor('netzero-line-liff')} ${'a'.repeat(17000)}` }
  };
  const next = jest.fn();
  createClientScope({ base: BASE, verifyAccess })(req, {}, next);
  expect(verifyAccess).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledWith();
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const handler = jest.fn();
  authenticateToken(req, res, handler);
  expect(res.status).toHaveBeenCalledWith(401);
  expect(handler).not.toHaveBeenCalled();
  expect(req.user).toBeUndefined();
});

test('verified line token on an allowed route passes', async () => {
  const { app, handler } = appWith();
  const token = tokenFor('netzero-line-liff');
  await request(app)
    .get(`${BASE}/reservations/my`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  await request(app)
    .post(`${BASE}/reservations/12/cancel`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  expect(handler).toHaveBeenCalledTimes(2);
});

test('verified line token on any other route gets 403 FORBIDDEN', async () => {
  const { app, handler } = appWith();
  const token = tokenFor('netzero-line-liff');
  const res = await request(app).get(`${BASE}/users`).set('Authorization', `Bearer ${token}`);
  expect(res.status).toBe(403);
  expect(res.body.code).toBe('FORBIDDEN');
  const write = await request(app)
    .delete(`${BASE}/products/3`)
    .set('Authorization', `Bearer ${token}`);
  expect(write.status).toBe(403);
  expect(handler).not.toHaveBeenCalled();
});

test('verified public token is never scoped', async () => {
  const { app, handler } = appWith();
  const token = tokenFor('netzero-public');
  await request(app).get(`${BASE}/users`).set('Authorization', `Bearer ${token}`).expect(200);
  await request(app)
    .delete(`${BASE}/products/3`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  expect(handler).toHaveBeenCalledTimes(2);
});

test('paths outside the API base pass', async () => {
  const { app, handler } = appWith();
  const token = tokenFor('netzero-line-liff');
  await request(app).get('/health').set('Authorization', `Bearer ${token}`).expect(200);
  await request(app).get('/api/v10/users').set('Authorization', `Bearer ${token}`).expect(200);
  await request(app).get('/api/v1').set('Authorization', `Bearer ${token}`).expect(200);
  expect(handler).toHaveBeenCalledTimes(3);
});

test('a verifier that throws is treated as an invalid token', async () => {
  const { app, handler } = appWith({
    verifyAccess: () => {
      throw new Error('boom');
    }
  });
  await request(app).get(`${BASE}/users`).set('Authorization', 'Bearer x').expect(200);
  expect(handler).toHaveBeenCalledTimes(1);
});

test('fail-closed shapes of an allowed route are refused for a verified line token', async () => {
  const { app, handler } = appWith();
  const auth = { Authorization: `Bearer ${tokenFor('netzero-line-liff')}` };
  for (const [method, path] of [
    ['get', `${BASE}/reservations/my/`],
    ['get', `${BASE}/USERS/ME`],
    ['get', '/API/V1/users'],
    ['head', `${BASE}/reservations/my`],
    ['get', `${BASE}/reservations/%6Dy`]
  ]) {
    const res = await request(app)[method](path).set(auth);
    expect([method, path, res.status]).toEqual([method, path, 403]);
  }
  const forbidden = await request(app).get(`${BASE}/users/me/`).set(auth);
  expect(forbidden.body.code).toBe('FORBIDDEN');
  expect(handler).not.toHaveBeenCalled();
});

test('a preflight carries no token and passes', async () => {
  const { app, handler } = appWith();
  await request(app)
    .options(`${BASE}/reservations`)
    .set('Access-Control-Request-Method', 'POST')
    .expect(200);
  expect(handler).toHaveBeenCalledTimes(1);
});

test('trailing text after a verified line token is scoped like the bare token', async () => {
  const { app, handler } = appWith();
  const token = tokenFor('netzero-line-liff');
  const denied = await request(app).get(`${BASE}/users`).set('Authorization', `Bearer ${token} x`);
  expect(denied.status).toBe(403);
  expect(denied.body.code).toBe('FORBIDDEN');
  expect(handler).not.toHaveBeenCalled();
  await request(app)
    .get(`${BASE}/reservations/my`)
    .set('Authorization', `Bearer ${token} x`)
    .expect(200);
  expect(handler).toHaveBeenCalledTimes(1);
});
