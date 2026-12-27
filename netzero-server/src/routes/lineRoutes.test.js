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
jest.mock('../config/database', () => ({ withTransaction: jest.fn((work) => work('tx')) }));
jest.mock('../models/LineAccountLink', () => ({ updateContactLineId: jest.fn() }));

const { generateKeyPairSync } = require('node:crypto');
const express = require('express');
const request = require('supertest');
const { requireLineRuntime } = require('../config/lineRuntime');
const { lineTicketLimiter } = require('../middleware/lineRateLimits');
const UserService = require('../services/UserService');
const LineAccountLink = require('../models/LineAccountLink');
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
  LineAccountLink.updateContactLineId.mockResolvedValue(true);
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

  test('a LINE ID is saved on the caller link and returned', async () => {
    const response = await put({ phoneNumber: '1', address: 'x', contactLineId: ' @Shop ' });
    expect(response.status).toBe(200);
    expect(LineAccountLink.updateContactLineId).toHaveBeenCalledWith(
      { userId: 9, contactLineId: '@shop' },
      { tx: 'tx' }
    );
    expect(response.body.data).toEqual({
      phoneNumber: '0812345678',
      address: '1 Main Road',
      contactLineId: '@shop'
    });
  });

  test('a body without a LINE ID leaves the saved one alone', async () => {
    await put({ phoneNumber: '1', address: 'x' }).expect(200);
    expect(LineAccountLink.updateContactLineId).not.toHaveBeenCalled();
  });

  test('an invalid LINE ID saves nothing', async () => {
    await put({ phoneNumber: '1', address: 'x', contactLineId: 'สมชาย' }).expect(400);
    expect(UserService.updateContact).not.toHaveBeenCalled();
    expect(LineAccountLink.updateContactLineId).not.toHaveBeenCalled();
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

describe('POST /line/order-tickets/check', () => {
  const TICKET = 'Ab_-'.repeat(10) + 'xyz';
  const ID_TOKEN = 'id-token-secret-value';
  const tickets = { checkTicket: jest.fn() };
  const check = (body, target = app) =>
    request(target)
      .post(`${BASE}/line/order-tickets/check`)
      .set('Content-Type', 'application/json')
      .send(body);
  beforeEach(() => {
    requireLineRuntime.mockReturnValue({ tickets });
    tickets.checkTicket.mockResolvedValue({ productId: 2, quantity: 3, expiresAt: 1800001800 });
  });

  test('passes only ticketId and idToken and answers with the product, quantity and ISO expiry', async () => {
    const response = await check({ ticketId: TICKET, idToken: ID_TOKEN, lineUserId: 'Ux' });
    expect(response.status).toBe(200);
    expect(tickets.checkTicket).toHaveBeenCalledTimes(1);
    expect(tickets.checkTicket).toHaveBeenCalledWith({ ticketId: TICKET, idToken: ID_TOKEN });
    expect(response.body.data).toEqual({
      productId: 2,
      quantity: 3,
      expiresAt: '2027-01-15T08:30:00.000Z'
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(lineTicketLimiter).toHaveBeenCalledTimes(1);
  });

  test('needs no session: it runs before LINE sign-in', async () => {
    const plain = express();
    plain.use(express.json());
    plain.use(`${BASE}/line`, lineRoutes);
    plain.use(errorHandler);
    await check({ ticketId: TICKET, idToken: ID_TOKEN }, plain).expect(200);
  });

  test.each([
    ['too short', 'A'.repeat(42)],
    ['too long', 'B'.repeat(44)],
    ['outside base64url', 'C'.repeat(42) + '+'],
    ['missing', undefined]
  ])('refuses a ticketId that is %s without echoing it', async (name, ticketId) => {
    const response = await check({ ticketId, idToken: ID_TOKEN });
    expect(response.status).toBe(400);
    if (ticketId) expect(JSON.stringify(response.body)).not.toContain(ticketId);
    expect(tickets.checkTicket).not.toHaveBeenCalled();
  });

  test('refuses a missing or oversized idToken', async () => {
    await check({ ticketId: TICKET }).expect(400);
    await check({ ticketId: TICKET, idToken: 'x'.repeat(4097) }).expect(400);
    expect(tickets.checkTicket).not.toHaveBeenCalled();
  });

  test('requires JSON', async () => {
    await request(app)
      .post(`${BASE}/line/order-tickets/check`)
      .set('Content-Type', 'text/plain')
      .send('x')
      .expect(400);
    expect(tickets.checkTicket).not.toHaveBeenCalled();
  });

  test.each([
    [
      'ORDER_TICKET_NOT_YOURS',
      403,
      'This order form was made for someone else. Tag the bot to get your own.'
    ],
    ['ORDER_TICKET_EXPIRED', 410, 'This order form has expired. Ask the bot again.']
  ])('%s answers %i with the safe message', async (code, status, message) => {
    tickets.checkTicket.mockRejectedValue(applicationError(code, message));
    const response = await check({ ticketId: TICKET, idToken: ID_TOKEN });
    expect(response.status).toBe(status);
    expect(response.body.message).toBe(message);
    expect(JSON.stringify(response.body)).not.toContain(TICKET);
    expect(JSON.stringify(response.body)).not.toContain(ID_TOKEN);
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
    await check({ ticketId: TICKET, idToken: ID_TOKEN }, scoped)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  });

  test('answers 503 while the feature is off', async () => {
    requireLineRuntime.mockImplementation(() => {
      throw applicationError('AUTH_NOT_READY', 'The LINE assistant is not available');
    });
    await check({ ticketId: TICKET, idToken: ID_TOKEN }).expect(503);
  });
});

describe('feature off', () => {
  test('the contact route does not need the LINE runtime', async () => {
    await put({ phoneNumber: '1', address: 'x' }).expect(200);
    expect(requireLineRuntime).not.toHaveBeenCalled();
  });
});
