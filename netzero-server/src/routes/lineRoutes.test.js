const mockActor = { userId: 9, role: 'user', client_id: 'netzero-line-liff', sid: 'session-1' };
jest.mock('../middleware/auth', () => ({
  authenticateToken: (req, res, next) => {
    req.user = mockActor;
    next();
  }
}));
jest.mock('../middleware/lineRateLimits', () => ({
  lineAuthLimiter: jest.fn((req, res, next) => next()),
  lineTicketLimiter: jest.fn((req, res, next) => next())
}));
jest.mock('../config/lineRuntime', () => ({ requireLineRuntime: jest.fn() }));
jest.mock('../services/UserService', () => ({ updateContact: jest.fn() }));

const { generateKeyPairSync } = require('node:crypto');
const express = require('express');
const request = require('supertest');
const { requireLineRuntime } = require('../config/lineRuntime');
const UserService = require('../services/UserService');
const { createClientScope } = require('../middleware/clientScope');
const { createJwtProfile, issueAccessToken, verifyAccessToken } = require('../security/jwtProfile');
const { errorHandler } = require('../middleware/errorHandler');
const { applicationError } = require('../errors/applicationError');
const lineRoutes = require('./lineRoutes');

const BASE = '/api/v1';
const user = {
  userId: 9,
  email: 'line-abc@line-users.invalid',
  firstName: 'Somchai',
  lastName: '',
  role: 'user',
  profileImage: null,
  phoneNumber: '0812345678',
  address: '1 Main Road',
  isActive: true,
  emailVerified: false,
  lastLogin: null,
  createdAt: '2026-12-18',
  updatedAt: '2026-12-18'
};

function buildApp(scope) {
  const app = express();
  app.use(express.json());
  if (scope) app.use(scope);
  app.use(`${BASE}/line`, lineRoutes);
  app.use(errorHandler);
  return app;
}
const app = buildApp();
const put = (body, target = app) =>
  request(target).put(`${BASE}/line/me/contact`).set('Content-Type', 'application/json').send(body);

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  UserService.updateContact.mockResolvedValue(user);
});

afterEach(() => console.error.mockRestore?.());

describe('PUT /line/me/contact', () => {
  test('contact changes only the caller: the service gets the token actor, never a body id', async () => {
    const response = await put({
      phoneNumber: '0812345678',
      address: '1 Main Road',
      userId: 1,
      id: 1,
      role: 'admin',
      firstName: 'Mallory'
    });
    expect(response.status).toBe(200);
    expect(UserService.updateContact).toHaveBeenCalledTimes(1);
    expect(UserService.updateContact).toHaveBeenCalledWith({
      actor: mockActor,
      phoneNumber: '0812345678',
      address: '1 Main Road'
    });
    expect(response.body.data).toEqual({
      phoneNumber: '0812345678',
      address: '1 Main Road'
    });
  });

  test('a person can clear a field', async () => {
    await put({ phoneNumber: '', address: null }).expect(200);
    expect(UserService.updateContact).toHaveBeenCalledWith({
      actor: mockActor,
      phoneNumber: '',
      address: null
    });
  });

  test.each([
    ['phoneNumber missing', { address: 'x' }],
    ['address missing', { phoneNumber: '1' }],
    ['phoneNumber over 20 characters', { phoneNumber: '1'.repeat(21), address: 'x' }],
    ['address over 500 characters', { phoneNumber: '1', address: 'x'.repeat(501) }],
    ['phoneNumber not a string', { phoneNumber: 5, address: 'x' }]
  ])('refuses %s before the service runs', async (name, body) => {
    await put(body).expect(400);
    expect(UserService.updateContact).not.toHaveBeenCalled();
  });

  test('requires JSON', async () => {
    await request(app)
      .put(`${BASE}/line/me/contact`)
      .set('Content-Type', 'text/plain')
      .send('x')
      .expect(400);
    expect(UserService.updateContact).not.toHaveBeenCalled();
  });

  test('responses are not cached by a shared cache', async () => {
    const response = await put({ phoneNumber: '1', address: 'x' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  test('is on the buyer allow-list for a verified LINE session', async () => {
    const keys = generateKeyPairSync('rsa', { modulusLength: 3072 });
    const profile = createJwtProfile({
      issuer: 'urn:netzero:test',
      audience: 'netzero-api',
      tokenUse: 'access',
      verificationKeys: { access: keys.publicKey },
      signingKey: { kid: 'access', key: keys.privateKey }
    });
    const token = issueAccessToken({
      actor: { userId: 9, email: 'buyer@example.test', role: 'user' },
      session: {
        id: Buffer.alloc(32, 1).toString('base64url'),
        clientId: 'netzero-line-liff',
        credentialGeneration: 0
      },
      profile,
      nowSeconds: Math.floor(Date.now() / 1000)
    });
    const scoped = buildApp(
      createClientScope({
        base: BASE,
        verifyAccess: (value) => verifyAccessToken({ token: value, profile })
      })
    );
    await put({ phoneNumber: '1', address: 'x' }, scoped)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  });

  test('a missing account is the service refusal, unchanged', async () => {
    UserService.updateContact.mockRejectedValue(applicationError('NOT_FOUND', 'User not found'));
    await put({ phoneNumber: '1', address: 'x' }).expect(404);
  });
});

describe('feature off', () => {
  test('the contact route does not need the LINE runtime', async () => {
    await put({ phoneNumber: '1', address: 'x' }).expect(200);
    expect(requireLineRuntime).not.toHaveBeenCalled();
  });
});
