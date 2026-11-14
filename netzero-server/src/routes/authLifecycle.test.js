jest.mock('../middleware/auth', () => ({
  authenticateToken: (req, res) => res.status(401).json({ success: false }),
  optionalAuth: (req, res, next) => next()
}));
jest.mock('../middleware/rateLimiter', () => ({ authLimiter: (req, res, next) => next() }));
jest.mock('../services/AuthService', () => ({
  register: jest.fn(), login: jest.fn(), verifyToken: jest.fn(), refreshToken: jest.fn(), logout: jest.fn()
}));
const request = require('supertest');
const app = require('express')();
const service = require('../services/AuthService');
app.use(require('express').json());
app.use('/api/v1/auth', require('./authRoutes'));
app.use(require('../middleware/errorHandler').errorHandler);
const post = route => request(app).post('/api/v1/auth/' + route);
beforeEach(() => jest.resetAllMocks());

test('refresh accepts refresh proof with expired access and returns no-store', async () => {
  service.refreshToken.mockResolvedValue({ token: 'new-access', accessToken: 'new-access',
    refreshToken: 'new-refresh', user: { userId: 7 } });
  const reply = await post('refresh').set('Authorization', 'Bearer expired').send({ refreshToken: 'selected-proof' });
  expect(reply.status).toBe(200);
  expect(reply.body.data.refreshToken).toBe('new-refresh');
  expect(reply.headers['cache-control']).toBe('no-store');
  expect(reply.headers.pragma).toBe('no-cache');
});
test('access alone cannot renew', async () => {
  const reply = await post('refresh').set('Authorization', 'Bearer access').send({});
  expect(reply.status).toBe(400);
  expect(service.refreshToken).not.toHaveBeenCalled();
  expect(reply.headers['cache-control']).toBe('no-store');
});
test('logout accepts consumed proof without access and reports the committed result', async () => {
  service.logout.mockResolvedValue({ revocation: 'confirmed' });
  const reply = await post('logout').send({ refreshToken: 'consumed-proof' });
  expect(reply.status).toBe(200);
  expect(reply.body.data.revocation).toBe('confirmed');
  expect(reply.headers['cache-control']).toBe('no-store');
});
test('reuse is a typed failure and storage details never reach the response or auth logs', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    service.refreshToken.mockRejectedValue(Object.assign(new Error('private-test-proof'), { code: 'REFRESH_REUSED' }));
    const reply = await post('refresh').send({ refreshToken: 'selected-proof' });
    expect(reply.status).toBe(401);
    expect(reply.body.code).toBe('REFRESH_REUSED');
    expect(JSON.stringify(reply.body)).not.toContain('private-test-proof');
    expect(JSON.stringify(log.mock.calls)).not.toContain('private-test-proof');
    expect(reply.headers.pragma).toBe('no-cache');
  } finally { log.mockRestore(); }
});
test('only authenticated backchannel proof can select a confidential client', async () => {
  service.logout.mockResolvedValue({ revocation: 'confirmed' });
  const secret = Buffer.alloc(32, 7).toString('base64url');
  await post('logout').auth('glocal-netzero-session', secret).send({ refreshToken: 'selected-proof', clientId: 'untrusted' }).expect(200);
  expect(service.logout).toHaveBeenCalledWith({ refreshToken: 'selected-proof',
    clientProof: { clientId: 'glocal-netzero-session', secret }, actor: undefined });
  await post('logout').set('Authorization', 'Basic invalid*').send({ refreshToken: 'selected-proof' }).expect(401);
});
test('credential endpoints reject form submissions and foreign browser origins', async () => {
  await post('login').type('form').send({ email: 'user@example.com', password: 'test-password' }).expect(400);
  const reply = await post('login').set('Origin', 'https://foreign.invalid')
    .send({ email: 'user@example.com', password: 'test-password' });
  expect(reply.status).toBe(403);
  expect(reply.headers['cache-control']).toBe('no-store');
  expect(service.login).not.toHaveBeenCalled();
});
