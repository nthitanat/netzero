const config = require('../config/env');
const rateLimit = require('express-rate-limit');
const { createLimiter } = require('./rateLimiter');

// Per IP. Sign-in and account routes share one budget; each verified LINE id also has its own
// quota inside the account service.
const lineAuthLimiter = createLimiter({
  windowMs: config.rateLimit.lineWindowMs,
  max: config.rateLimit.lineAuthMax,
  message: 'Too many LINE sign-in attempts from this IP, please try again later.'
});

// Per IP, for the order ticket check (Task 11).
const lineTicketLimiter = createLimiter({
  windowMs: config.rateLimit.lineWindowMs,
  max: config.rateLimit.lineTicketMax,
  message: 'Too many order form requests from this IP, please try again later.'
});

// One fixed key: every webhook delivery comes from LINE's servers, so per-IP counting means
// nothing here. It runs after the signature check, so forged calls never spend it.
const lineWebhookLimiter = rateLimit({
  windowMs: config.rateLimit.lineWebhookWindowMs,
  limit: config.rateLimit.lineWebhookMax,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: () => 'line-webhook',
  message: { success: false, message: 'Too many LINE webhook deliveries. Retry later.' }
});

module.exports = { lineAuthLimiter, lineTicketLimiter, lineWebhookLimiter };
