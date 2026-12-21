jest.mock('../middleware/lineRateLimits', () => ({
  lineAuthLimiter: jest.fn((req, res, next) => next()),
  lineTicketLimiter: jest.fn((req, res, next) => next()),
  lineWebhookLimiter: jest.fn((req, res, next) => next())
}));
jest.mock('../config/lineRuntime', () => ({
  requireLineRuntime: jest.fn(),
  getLineWebhookVerifier: jest.fn()
}));

const { createHmac } = require('node:crypto');
const express = require('express');
const request = require('supertest');
const { requireLineRuntime, getLineWebhookVerifier } = require('../config/lineRuntime');
const { lineWebhookLimiter } = require('../middleware/lineRateLimits');
const { createLineSignatureVerifier } = require('../security/lineSignature');
const { errorHandler } = require('../middleware/errorHandler');
const { applicationError } = require('../errors/applicationError');
const lineWebhookRoutes = require('./lineWebhookRoutes');

const SECRET = '0123456789abcdef0123456789abcdef';
const BASE = '/api/v1';
const sign = (body) => createHmac('sha256', SECRET).update(body).digest('base64');
const event = {
  type: 'message',
  mode: 'active',
  timestamp: 1766000000000,
  webhookEventId: '01JABCDEF',
  deliveryContext: { isRedelivery: false },
  source: { type: 'user', userId: 'U' + 'a'.repeat(32) },
  replyToken: 'reply-token',
  message: { id: '1', type: 'text', text: 'hello' }
};

// As in server.js: the webhook mounts before the global JSON parser.
const app = express();
app.use(`${BASE}/line/webhook`, lineWebhookRoutes);
app.use(express.json());
app.use(errorHandler);

const post = (payload, signature) => {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return request(app)
    .post(`${BASE}/line/webhook`)
    .set('Content-Type', 'application/json')
    .set('X-Line-Signature', signature ?? sign(body))
    .send(body);
};

let accept;
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  accept = jest.fn();
  getLineWebhookVerifier.mockReturnValue(createLineSignatureVerifier(SECRET));
  requireLineRuntime.mockReturnValue({ events: { accept } });
});
afterEach(() => jest.restoreAllMocks());

test('a signed delivery hands its events to the event service and answers 200', async () => {
  const response = await post({ destination: 'Ubot', events: [event] });
  expect(response.status).toBe(200);
  expect(response.body.success).toBe(true);
  expect(accept).toHaveBeenCalledTimes(1);
  // Events reach the service unchanged: unknown LINE fields are kept.
  expect(accept).toHaveBeenCalledWith([event]);
  expect(lineWebhookLimiter).toHaveBeenCalledTimes(1);
});

test("LINE's verify call (no events) answers 200", async () => {
  const response = await post({ destination: 'Ubot', events: [] });
  expect(response.status).toBe(200);
  expect(accept).toHaveBeenCalledWith([]);
});

test('the controller is not reached on a bad signature, and the budget is not spent', async () => {
  const body = JSON.stringify({ destination: 'Ubot', events: [event] });
  const response = await post(body, sign(body + ' '));
  expect(response.status).toBe(401);
  expect(response.body.code).toBe('UNAUTHORIZED');
  expect(requireLineRuntime).not.toHaveBeenCalled();
  expect(accept).not.toHaveBeenCalled();
  expect(lineWebhookLimiter).not.toHaveBeenCalled();
});

test('a wrong shape answers 400 and nothing is accepted', async () => {
  for (const payload of [
    { events: [] },
    { destination: 'Ubot' },
    { destination: 5, events: [] },
    { destination: 'Ubot', events: {} },
    { destination: 'Ubot', events: ['text'] },
    { destination: 'Ubot', events: Array.from({ length: 101 }, () => event) },
    [],
    null,
    'text'
  ]) {
    const response = await post(JSON.stringify(payload));
    expect(response.status).toBe(400);
  }
  expect(accept).not.toHaveBeenCalled();
});

test('invalid JSON answers 400', async () => {
  const response = await post('{"destination":"Ubot","events":[');
  expect(response.status).toBe(400);
  expect(accept).not.toHaveBeenCalled();
});

test('100 events are allowed', async () => {
  const events = Array.from({ length: 100 }, () => event);
  const response = await post({ destination: 'Ubot', events });
  expect(response.status).toBe(200);
  expect(accept.mock.calls[0][0]).toHaveLength(100);
});

test('body over 64 KB answers 413', async () => {
  const response = await post({ destination: 'Ubot', events: [], pad: 'x'.repeat(65 * 1024) });
  expect(response.status).toBe(413);
  expect(accept).not.toHaveBeenCalled();
});

test('feature off answers 200 and ignores events', async () => {
  getLineWebhookVerifier.mockReturnValue(null);
  requireLineRuntime.mockImplementation(() => {
    throw applicationError('AUTH_NOT_READY', 'The LINE assistant is not available');
  });
  const response = await post({ destination: 'Ubot', events: [event] }, 'unsigned');
  expect(response.status).toBe(200);
  expect(response.body.success).toBe(true);
  expect(accept).not.toHaveBeenCalled();
});

test('feature on but no event service yet answers 200', async () => {
  requireLineRuntime.mockReturnValue({});
  const response = await post({ destination: 'Ubot', events: [event] });
  expect(response.status).toBe(200);
});

test("controller answers before accept's background work finishes", async () => {
  let finish;
  const background = new Promise((resolve) => {
    finish = resolve;
  });
  let done = false;
  accept.mockImplementation(() => {
    background.then(() => {
      done = true;
    });
  });
  const response = await post({ destination: 'Ubot', events: [event] });
  expect(response.status).toBe(200);
  expect(done).toBe(false);
  finish();
  await background;
});

test('a rejected or throwing accept never becomes an unhandled rejection or a 500 body leak', async () => {
  accept.mockImplementation(() => Promise.reject(new Error('text: private words')));
  const rejected = await post({ destination: 'Ubot', events: [event] });
  expect(rejected.status).toBe(200);
  accept.mockImplementation(() => {
    throw new Error('text: private words');
  });
  const thrown = await post({ destination: 'Ubot', events: [event] });
  expect(thrown.status).toBe(500);
  expect(thrown.text).not.toContain('private words');
});
