const mockOrder = [];
const mockActor = {
  userId: 9,
  role: 'user',
  client_id: 'netzero-public',
  sid: 'session-1'
};
jest.mock('../middleware/auth', () => ({
  authenticateToken: (req, res, next) => {
    mockOrder.push('authenticateToken');
    req.user = mockActor;
    next();
  }
}));
jest.mock('../middleware/rateLimiter', () => ({
  authLimiter: jest.fn((req, res, next) => {
    mockOrder.push('authLimiter');
    next();
  })
}));
jest.mock('../middleware/lineRateLimits', () => ({
  lineAuthLimiter: jest.fn((req, res, next) => {
    mockOrder.push('lineAuthLimiter');
    next();
  }),
  lineTicketLimiter: jest.fn((req, res, next) => next())
}));
jest.mock('../config/lineRuntime', () => ({ requireLineRuntime: jest.fn() }));

const { generateKeyPairSync } = require('node:crypto');
const express = require('express');
const request = require('supertest');
const { requireLineRuntime } = require('../config/lineRuntime');
const { authLimiter } = require('../middleware/rateLimiter');
const { lineAuthLimiter } = require('../middleware/lineRateLimits');
const { createClientScope } = require('../middleware/clientScope');
const { createJwtProfile, issueAccessToken, verifyAccessToken } = require('../security/jwtProfile');
const { errorHandler } = require('../middleware/errorHandler');
const { applicationError } = require('../errors/applicationError');
const lineAuthRoutes = require('./lineAuthRoutes');

const BASE = '/api/v1';
const ID_TOKEN = 'id-token-secret-value';
const UNDO_ID = 'A'.repeat(43);
const accounts = {
  signIn: jest.fn(),
  createAutomaticAccount: jest.fn(),
  connect: jest.fn(),
  undo: jest.fn(),
  unlink: jest.fn(),
  readStatus: jest.fn()
};
const pair = {
  token: 'access',
  accessToken: 'access',
  refreshToken: 'refresh',
  accessTokenExpiresAt: 1800000900,
  refreshTokenExpiresAt: 1800086400,
  sessionId: 'sid',
  tokenType: 'Bearer',
  user: {
    userId: 7,
    email: 'line-abc@line-users.invalid',
    firstName: 'Somchai',
    lastName: '',
    role: 'user',
    profileImage: null,
    phoneNumber: null,
    address: null,
    isActive: true,
    emailVerified: false,
    lastLogin: null,
    createdAt: '2026-12-18',
    updatedAt: '2026-12-18'
  }
};

function buildApp({ scope } = {}) {
  const app = express();
  app.use(express.json());
  if (scope) app.use(scope);
  app.use(`${BASE}/auth/line`, lineAuthRoutes);
  app.use(errorHandler);
  return app;
}
const app = buildApp();
const json = (method, path) =>
  request(app)[method](`${BASE}/auth/line${path}`).set('Content-Type', 'application/json');

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockOrder.length = 0;
  requireLineRuntime.mockReturnValue({ accounts });
  accounts.signIn.mockResolvedValue(pair);
  accounts.createAutomaticAccount.mockResolvedValue(pair);
  accounts.connect.mockResolvedValue({ linkedAt: 1800000000, movedReservationCount: 2 });
  accounts.undo.mockResolvedValue({ restored: true });
  accounts.unlink.mockResolvedValue({ unlinked: true });
  accounts.readStatus.mockResolvedValue({
    isLinked: true,
    linkedAt: 1800000000,
    maskedAccount: 'Somchai (s***@example.com)',
    contactLineId: 'somchai.j',
    undoOffer: { expiresAt: 1800604800 }
  });
});

describe('POST /auth/line/session and /auth/line/account', () => {
  test('session route validates the body and returns the login shape', async () => {
    const response = await json('post', '/session').send({ idToken: ID_TOKEN, extra: 'ignored' });
    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.data).toEqual({
      token: 'access',
      accessToken: 'access',
      refreshToken: 'refresh',
      accessTokenExpiresAt: 1800000900,
      refreshTokenExpiresAt: 1800086400,
      sessionId: 'sid',
      tokenType: 'Bearer',
      user: expect.objectContaining({ id: 7, email: 'line-abc@line-users.invalid', role: 'user' })
    });
    expect(response.body.data.user.userId).toBeUndefined();
    expect(accounts.signIn).toHaveBeenCalledWith({ idToken: ID_TOKEN });
  });

  test.each([
    ['missing', {}],
    ['empty', { idToken: '' }],
    ['not a string', { idToken: 12 }],
    ['over 4096 characters', { idToken: 'a'.repeat(4097) }]
  ])('session rejects an idToken that is %s before the service runs', async (name, body) => {
    const response = await json('post', '/session').send(body);
    expect(response.status).toBe(400);
    expect(accounts.signIn).not.toHaveBeenCalled();
    expect(requireLineRuntime).not.toHaveBeenCalled();
  });

  test('an idToken of exactly 4096 characters is accepted', async () => {
    await json('post', '/session')
      .send({ idToken: 'a'.repeat(4096) })
      .expect(200);
  });

  test('account creates through the service and returns the login shape with 201', async () => {
    const response = await json('post', '/account').send({ idToken: ID_TOKEN });
    expect(response.status).toBe(201);
    expect(response.body.data.user.id).toBe(7);
    expect(response.body.data.accessToken).toBe('access');
    expect(accounts.createAutomaticAccount).toHaveBeenCalledWith({ idToken: ID_TOKEN });
    await json('post', '/account').send({}).expect(400);
    expect(accounts.createAutomaticAccount).toHaveBeenCalledTimes(1);
  });

  test('account passes optional contact details, with the LINE ID normalised', async () => {
    const contact = { phoneNumber: '0812345678', address: '1 Main Road' };
    await json('post', '/account')
      .send({ idToken: ID_TOKEN, contact: { ...contact, contactLineId: ' Somchai.J ' } })
      .expect(201);
    expect(accounts.createAutomaticAccount).toHaveBeenCalledWith({
      idToken: ID_TOKEN,
      contact: { ...contact, contactLineId: 'somchai.j' }
    });
  });

  test.each([{}, { contactLineId: '' }, { contactLineId: null }, { contactLineId: '@shop' }])(
    'account accepts contact %j',
    async (contact) => {
      await json('post', '/account').send({ idToken: ID_TOKEN, contact }).expect(201);
      expect(accounts.createAutomaticAccount).toHaveBeenCalledWith({ idToken: ID_TOKEN, contact });
    }
  );

  test.each([
    ['a Thai LINE ID', { contactLineId: 'สมชาย' }],
    ['a URL as LINE ID', { contactLineId: 'https://line.me/x' }],
    ['a LINE ID with a space inside', { contactLineId: 'a b' }],
    ['a LINE ID over 20 characters', { contactLineId: 'a'.repeat(21) }],
    ['a phone number over 20 characters', { phoneNumber: '1'.repeat(21) }],
    ['an address over 500 characters', { address: 'x'.repeat(501) }]
  ])('account refuses %s and never repeats it', async (name, contact) => {
    const response = await json('post', '/account').send({ idToken: ID_TOKEN, contact });
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).not.toContain(Object.values(contact)[0]);
    expect(accounts.createAutomaticAccount).not.toHaveBeenCalled();
  });

  test('both use JSON only, then lineAuthLimiter, before the service', async () => {
    await request(app)
      .post(`${BASE}/auth/line/session`)
      .set('Content-Type', 'text/plain')
      .send(ID_TOKEN)
      .expect(400);
    expect(accounts.signIn).not.toHaveBeenCalled();
    for (const path of ['/session', '/account']) {
      mockOrder.length = 0;
      await json('post', path).send({ idToken: ID_TOKEN });
      expect(mockOrder).toEqual(['lineAuthLimiter']);
    }
    expect(authLimiter).not.toHaveBeenCalled();
  });

  test('service refusals keep their status and code', async () => {
    accounts.signIn.mockRejectedValue(applicationError('ACCOUNT_LINK_REQUIRED', 'Link needed'));
    const needed = await json('post', '/session').send({ idToken: ID_TOKEN });
    expect(needed.status).toBe(409);
    expect(needed.body.code).toBe('ACCOUNT_LINK_REQUIRED');
    accounts.signIn.mockRejectedValue(applicationError('AUTH_OVERLOADED', 'Slow down'));
    const slow = await json('post', '/session').send({ idToken: ID_TOKEN });
    expect(slow.status).toBe(429);
    expect(slow.headers['retry-after']).toBe('1');
  });
});

afterEach(() => console.error.mockRestore?.());

describe('feature off', () => {
  test.each([
    ['post', '/session', { idToken: ID_TOKEN }],
    ['post', '/account', { idToken: ID_TOKEN }],
    ['post', '/link', { idToken: ID_TOKEN, confirm: true }],
    ['post', '/link/undo', { idToken: ID_TOKEN }],
    ['get', '/link', undefined],
    ['post', '/unlink', { password: 'secret-password' }]
  ])('%s %s answers 503 AUTH_NOT_READY', async (method, path, body) => {
    requireLineRuntime.mockImplementation(() => {
      throw applicationError('AUTH_NOT_READY', 'The LINE assistant is not available');
    });
    const response = await json(method, path).send(body);
    expect(response.status).toBe(503);
    expect(response.body.code).toBe('AUTH_NOT_READY');
    expect(JSON.stringify(response.body)).not.toContain('LINE assistant');
  });
});

describe('POST /auth/line/link (connect)', () => {
  test('connect passes the token actor, the ID token and confirm after lineAuthLimiter', async () => {
    const response = await json('post', '/link').send({
      idToken: ID_TOKEN,
      confirm: true,
      userId: 1,
      actor: { role: 'admin' }
    });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({
      linkedAt: '2027-01-15T08:00:00.000Z',
      movedReservationCount: 2
    });
    expect(accounts.connect).toHaveBeenCalledWith({
      actor: mockActor,
      idToken: ID_TOKEN,
      confirm: true
    });
    expect(mockOrder).toEqual(['lineAuthLimiter', 'authenticateToken']);
    expect(lineAuthLimiter).toHaveBeenCalledTimes(1);
    expect(authLimiter).not.toHaveBeenCalled();
  });

  test.each([
    ['confirm missing', { idToken: ID_TOKEN }],
    ['confirm false', { idToken: ID_TOKEN, confirm: false }],
    ['confirm a string', { idToken: ID_TOKEN, confirm: 'true' }],
    ['idToken missing', { confirm: true }]
  ])('connect refuses %s before the service runs', async (name, body) => {
    await json('post', '/link').send(body).expect(400);
    expect(accounts.connect).not.toHaveBeenCalled();
  });

  test('a conflict from the service is a 409', async () => {
    accounts.connect.mockRejectedValue(applicationError('CONFLICT', 'Already linked'));
    const response = await json('post', '/link').send({ idToken: ID_TOKEN, confirm: true });
    expect(response.status).toBe(409);
  });
});

describe('POST /auth/line/link/undo', () => {
  test('undo sends undoId and idToken and uses lineAuthLimiter', async () => {
    const response = await json('post', '/link/undo').send({ undoId: UNDO_ID, idToken: ID_TOKEN });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ restored: true });
    expect(accounts.undo).toHaveBeenCalledWith({ undoId: UNDO_ID, idToken: ID_TOKEN });
    expect(mockOrder).toEqual(['lineAuthLimiter']);
  });

  test('undo accepts a body without undoId', async () => {
    await json('post', '/link/undo').send({ idToken: ID_TOKEN }).expect(200);
    expect(accounts.undo).toHaveBeenCalledWith({ undoId: undefined, idToken: ID_TOKEN });
  });

  test.each([
    ['too short', 'A'.repeat(42)],
    ['too long', 'A'.repeat(44)],
    ['outside base64url', 'A'.repeat(42) + '+'],
    ['not a string', 7]
  ])('undo refuses an undoId that is %s', async (name, undoId) => {
    const response = await json('post', '/link/undo').send({ undoId, idToken: ID_TOKEN });
    expect(response.status).toBe(400);
    if (typeof undoId === 'string') expect(JSON.stringify(response.body)).not.toContain(undoId);
    expect(accounts.undo).not.toHaveBeenCalled();
  });

  test('undo needs an idToken', async () => {
    await json('post', '/link/undo').send({ undoId: UNDO_ID }).expect(400);
    expect(accounts.undo).not.toHaveBeenCalled();
  });
});

describe('GET /auth/line/link', () => {
  test('returns the link status for the token actor', async () => {
    const response = await request(app).get(`${BASE}/auth/line/link`);
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({
      isLinked: true,
      linkedAt: '2027-01-15T08:00:00.000Z',
      maskedAccount: 'Somchai (s***@example.com)',
      contactLineId: 'somchai.j',
      undoOffer: { expiresAt: '2027-01-22T08:00:00.000Z' }
    });
    expect(accounts.readStatus).toHaveBeenCalledWith({ actor: mockActor });
    expect(mockOrder).toEqual(['authenticateToken']);
  });

  test('an unlinked account reads as all empty', async () => {
    accounts.readStatus.mockResolvedValue({
      isLinked: false,
      linkedAt: null,
      maskedAccount: null,
      undoOffer: null
    });
    const response = await request(app).get(`${BASE}/auth/line/link`);
    expect(response.body.data).toEqual({
      isLinked: false,
      linkedAt: null,
      maskedAccount: null,
      contactLineId: null,
      undoOffer: null
    });
  });
});

describe('POST /auth/line/unlink', () => {
  test('unlink sends the password to the service and uses authLimiter first', async () => {
    const response = await json('post', '/unlink').send({ password: 'secret-password' });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ unlinked: true });
    expect(accounts.unlink).toHaveBeenCalledWith({ actor: mockActor, password: 'secret-password' });
    expect(authLimiter).toHaveBeenCalledTimes(1);
    expect(mockOrder).toEqual(['authLimiter', 'authenticateToken']);
    expect(lineAuthLimiter).not.toHaveBeenCalled();
  });

  test.each([
    ['missing', {}],
    ['empty', { password: '' }],
    ['not a string', { password: 5 }],
    ['over 100 characters', { password: 'p'.repeat(101) }]
  ])('unlink refuses a password that is %s', async (name, body) => {
    await json('post', '/unlink').send(body).expect(400);
    expect(accounts.unlink).not.toHaveBeenCalled();
  });

  test('a wrong password is the service refusal, unchanged', async () => {
    accounts.unlink.mockRejectedValue(applicationError('INVALID_PROOF', 'Wrong password'));
    const response = await json('post', '/unlink').send({ password: 'nope' });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('INVALID_PROOF');
  });
});

describe('transport and privacy', () => {
  test('responses are no-store, successes and refusals alike', async () => {
    const ok = await json('post', '/session').send({ idToken: ID_TOKEN });
    const refused = await json('post', '/session').send({});
    for (const response of [ok, refused]) {
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers.pragma).toBe('no-cache');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
    }
  });

  test('request bodies and tokens are never logged', async () => {
    const spies = ['log', 'info', 'warn', 'error', 'debug'].map((level) =>
      jest.spyOn(console, level).mockImplementation(() => {})
    );
    accounts.signIn.mockRejectedValueOnce(new Error('boom'));
    accounts.unlink.mockRejectedValueOnce(applicationError('INVALID_PROOF', 'Wrong password'));
    await json('post', '/session').send({ idToken: ID_TOKEN });
    await json('post', '/session').send({ idToken: 12 });
    await json('post', '/session').send({ idToken: ID_TOKEN });
    await json('post', '/unlink').send({ password: 'secret-password' });
    await json('post', '/link/undo').send({ undoId: UNDO_ID, idToken: ID_TOKEN });
    const logged = spies.flatMap((spy) => spy.mock.calls.map((args) => JSON.stringify(args)));
    expect(logged.length).toBeGreaterThan(0);
    for (const line of logged) {
      expect(line).not.toContain(ID_TOKEN);
      expect(line).not.toContain('secret-password');
      expect(line).not.toContain(UNDO_ID);
      expect(line).not.toContain('access');
    }
    spies.forEach((spy) => spy.mockRestore());
  });
});

describe('a LINE session through the real clientScope', () => {
  const pairKeys = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const profile = createJwtProfile({
    issuer: 'urn:netzero:test',
    audience: 'netzero-api',
    tokenUse: 'access',
    verificationKeys: { access: pairKeys.publicKey },
    signingKey: { kid: 'access', key: pairKeys.privateKey }
  });
  const lineToken = issueAccessToken({
    actor: { userId: 7, email: 'buyer@example.test', role: 'user' },
    session: {
      id: Buffer.alloc(32, 1).toString('base64url'),
      clientId: 'netzero-line-liff',
      credentialGeneration: 0
    },
    profile,
    nowSeconds: Math.floor(Date.now() / 1000)
  });
  const scoped = buildApp({
    scope: createClientScope({
      base: BASE,
      verifyAccess: (token) => verifyAccessToken({ token, profile })
    })
  });
  const as = (method, path) =>
    request(scoped)
      [method](`${BASE}/auth/line${path}`)
      .set('Content-Type', 'application/json')
      .set('Authorization', `Bearer ${lineToken}`);

  test('cannot reach connect or unlink', async () => {
    const connect = await as('post', '/link').send({ idToken: ID_TOKEN, confirm: true });
    const unlink = await as('post', '/unlink').send({ password: 'secret-password' });
    expect(connect.status).toBe(403);
    expect(connect.body.code).toBe('FORBIDDEN');
    expect(unlink.status).toBe(403);
    expect(accounts.connect).not.toHaveBeenCalled();
    expect(accounts.unlink).not.toHaveBeenCalled();
    expect(authLimiter).not.toHaveBeenCalled();
  });

  test('can still reach status and undo', async () => {
    await as('get', '/link').expect(200);
    await as('post', '/link/undo').send({ idToken: ID_TOKEN }).expect(200);
    await as('post', '/session').send({ idToken: ID_TOKEN }).expect(200);
    await as('post', '/account').send({ idToken: ID_TOKEN }).expect(201);
  });
});
