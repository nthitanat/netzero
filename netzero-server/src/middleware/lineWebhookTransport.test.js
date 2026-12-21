const { createHmac } = require('node:crypto');
const express = require('express');
const request = require('supertest');
const { createLineSignatureVerifier } = require('../security/lineSignature');
const { createLineWebhookTransport } = require('./lineWebhookTransport');
const { errorHandler } = require('./errorHandler');

const SECRET = '0123456789abcdef0123456789abcdef';
const sign = (body) => createHmac('sha256', SECRET).update(body).digest('base64');
const PATH = '/api/v1/line/webhook';

function buildApp({ verifier = createLineSignatureVerifier(SECRET) } = {}) {
  const reached = jest.fn();
  const ignored = jest.fn();
  const app = express();
  app.post(PATH, createLineWebhookTransport({ getVerifier: () => verifier }), (req, res) => {
    reached(req.body);
    res.json({ reached: true });
  });
  app.post(PATH, (req, res) => {
    ignored(req.body);
    res.json({ ignored: true });
  });
  app.use(errorHandler);
  return { app, reached, ignored };
}
const UNSIGNED = Symbol('unsigned');
const post = (app, body, signature = sign(body), type = 'application/json') => {
  const call = request(app).post(PATH).set('Content-Type', type);
  if (signature !== UNSIGNED) call.set('X-Line-Signature', signature);
  return call.send(body);
};
const BODY = JSON.stringify({ destination: 'Uabc', events: [{ type: 'message' }] });

let logged;
beforeEach(() => {
  logged = [];
  for (const level of ['log', 'info', 'warn', 'error']) {
    jest.spyOn(console, level).mockImplementation((...args) => logged.push(args));
  }
});
afterEach(() => jest.restoreAllMocks());

test('valid signature over raw bytes is accepted and the JSON is parsed', async () => {
  const { app, reached } = buildApp();
  const response = await post(app, BODY);
  expect(response.status).toBe(200);
  expect(reached).toHaveBeenCalledWith(JSON.parse(BODY));
});

test('one changed byte is refused and the next handler is not reached', async () => {
  const { app, reached, ignored } = buildApp();
  const response = await post(app, BODY.replace('Uabc', 'Uabd'), sign(BODY));
  expect(response.status).toBe(401);
  expect(response.body.code).toBe('UNAUTHORIZED');
  expect(reached).not.toHaveBeenCalled();
  expect(ignored).not.toHaveBeenCalled();
});

test('missing or wrong-length signature is refused without throwing', async () => {
  const { app, reached } = buildApp();
  for (const signature of [UNSIGNED, '', 'abc', sign(BODY) + 'AA', '%%%%']) {
    const response = await post(app, BODY, signature);
    expect(response.status).toBe(401);
  }
  expect(reached).not.toHaveBeenCalled();
});

test('a body that is not JSON is refused before any parsing', async () => {
  const { app, reached } = buildApp();
  const response = await post(app, 'destination=x', sign('destination=x'), 'text/plain');
  expect(response.status).toBe(401);
  expect(reached).not.toHaveBeenCalled();
});

test('body over 64 KB answers 413', async () => {
  const { app, reached } = buildApp();
  const big = JSON.stringify({ destination: 'U', events: [], pad: 'x'.repeat(64 * 1024) });
  const response = await post(app, big);
  expect(response.status).toBe(413);
  expect(response.body.code).toBe('PAYLOAD_TOO_LARGE');
  expect(reached).not.toHaveBeenCalled();
});

test('invalid JSON with a valid signature answers 400, never 500', async () => {
  const { app, reached } = buildApp();
  for (const body of ['{"destination":', 'not json', '']) {
    const response = await post(app, body);
    expect(response.status).toBe(400);
  }
  expect(reached).not.toHaveBeenCalled();
});

test('feature off skips to the next route without checking the signature', async () => {
  const { app, reached, ignored } = buildApp({ verifier: null });
  const response = await post(app, BODY, 'not-a-signature');
  expect(response.status).toBe(200);
  expect(response.body).toEqual({ ignored: true });
  expect(reached).not.toHaveBeenCalled();
});

test('the secret, signature and body never appear in logs or errors', async () => {
  const { app } = buildApp();
  const secretBody = JSON.stringify({ destination: 'Uabc', events: [{ text: 'private words' }] });
  const responses = [
    await post(app, secretBody, sign(BODY)),
    await post(app, secretBody.slice(0, -1), sign(secretBody.slice(0, -1))),
    await post(app, secretBody, 'garbled')
  ];
  const seen = JSON.stringify(logged) + responses.map((r) => r.text).join('');
  for (const value of [SECRET, sign(BODY), 'private words', 'garbled']) {
    expect(seen).not.toContain(value);
  }
});
