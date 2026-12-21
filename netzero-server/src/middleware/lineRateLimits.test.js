const express = require('express');
const request = require('supertest');

function loadLimiter(env) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  let limiter;
  jest.isolateModules(() => {
    limiter = require('./lineRateLimits').lineWebhookLimiter;
  });
  process.env = saved;
  return limiter;
}

test('the webhook budget is one shared key, configurable, defaulting to 1200 a minute', async () => {
  const defaults = require('../config/env').rateLimit;
  expect(defaults.lineWebhookMax).toBe(1200);
  expect(defaults.lineWebhookWindowMs).toBe(60000);

  const limiter = loadLimiter({ LINE_WEBHOOK_RATE_LIMIT_MAX_REQUESTS: '2' });
  const app = express();
  app.set('trust proxy', true);
  app.post('/hook', limiter, (req, res) => res.json({ ok: true }));
  const send = (ip) => request(app).post('/hook').set('X-Forwarded-For', ip);
  expect((await send('203.0.113.1')).status).toBe(200);
  expect((await send('203.0.113.2')).status).toBe(200);
  // A third address shares the same budget.
  expect((await send('198.51.100.9')).status).toBe(429);
});
