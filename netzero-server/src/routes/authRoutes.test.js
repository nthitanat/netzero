jest.mock('../middleware/auth', () => ({
  authenticateToken: (req, res, next) => { req.user = { userId: 7, role: 'user' }; next(); },
  optionalAuth: (req, res, next) => {
    if (req.headers.authorization?.startsWith('Bearer ')) req.user = { userId: 7, role: 'user' };
    next();
  }
}));
jest.mock('../middleware/rateLimiter', () => ({ authLimiter: (req, res, next) => next() }));
jest.mock('../services/AuthService', () => ({
  register: jest.fn(), login: jest.fn(), verifyToken: jest.fn(), refreshToken: jest.fn(), logout: jest.fn()
}));

const express = require('express');
const request = require('supertest');
const Service = require('../services/AuthService');
const router = require('./authRoutes');
const { errorHandler } = require('../middleware/errorHandler');

const app = express();
app.use(express.json());
app.use('/api/v1/auth', router);
app.use(errorHandler);

beforeEach(() => jest.clearAllMocks());

test('registration passes normalized input and preserves user response', async () => {
  Service.register.mockResolvedValue({
    token: 'signed', user: { userId: 7, email: 'user@example.com', firstName: 'Test', lastName: 'User' }
  });
  const response = await request(app).post('/api/v1/auth/register').send({
    email: 'USER@EXAMPLE.COM', password: 'secret123', firstName: 'Test', lastName: 'User'
  });
  expect(response.status).toBe(201);
  expect(Service.register).toHaveBeenCalledWith({ data: {
    email: 'user@example.com', password: 'secret123', firstName: 'Test', lastName: 'User'
  } });
  expect(response.body.data.user.id).toBe(7);
  expect(response.body.data.user.passwordHash).toBeUndefined();
});

test('invalid registration fails before service call', async () => {
  const response = await request(app).post('/api/v1/auth/register').send({ email: 'bad' });
  expect(response.status).toBe(400);
  expect(Service.register).not.toHaveBeenCalled();
});
test('login preserves token/user aliases and returns the complete persisted pair', async () => {
  Service.login.mockResolvedValue({ token: 'access', accessToken: 'access', refreshToken: 'refresh',
    accessTokenExpiresAt: 1800000900, refreshTokenExpiresAt: 1800604800, sessionId: 'session-ref', tokenType: 'Bearer',
    user: { userId: 7, email: 'user@example.com', firstName: 'Test', lastName: 'Buyer', passwordHash: 'private' } });
  const response = await request(app).post('/api/v1/auth/login').send({ email: 'user@example.com', password: 'correct-password' });
  expect(response.status).toBe(200);
  expect(response.body.data).toMatchObject({ token: 'access', accessToken: 'access', refreshToken: 'refresh',
    accessTokenExpiresAt: 1800000900, refreshTokenExpiresAt: 1800604800, sessionId: 'session-ref', tokenType: 'Bearer' });
  expect(response.body.data.user.id).toBe(7); expect(response.body.data.user.passwordHash).toBeUndefined();
});
test('logout awaits server revocation and passes the selected proof and authenticated actor', async () => {
  let release, started;
  const entered = new Promise(resolve => { started = resolve; });
  Service.logout.mockImplementation(() => { started(); return new Promise(resolve => { release = resolve; }); });
  let responseFinished = false;
  const pending = request(app).post('/api/v1/auth/logout').set('Authorization', 'Bearer current').send({ refreshToken: 'selected-proof' })
    .then(response => { responseFinished = true; return response; });
  await entered;
  expect(responseFinished).toBe(false);
  release({ revocation: 'confirmed' });
  const response = await pending;
  expect(response.body.data.revocation).toBe('confirmed');
  expect(Service.logout).toHaveBeenCalledWith(expect.objectContaining({ refreshToken: 'selected-proof', actor: { userId: 7, role: 'user' } }));
});
test('refresh forwards refresh proof and returns the complete replacement pair', async () => {
  Service.refreshToken.mockResolvedValue({ token: 'new-access', accessToken: 'new-access', refreshToken: 'new-refresh',
    user: { userId: 7, email: 'user@example.com' } });
  const response = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: 'selected-proof' });
  expect(response.body.data.refreshToken).toBe('new-refresh');
  expect(Service.refreshToken).toHaveBeenCalledWith(expect.objectContaining({ refreshToken: 'selected-proof' }));
});
