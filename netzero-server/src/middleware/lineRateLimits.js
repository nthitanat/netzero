const config = require('../config/env');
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

module.exports = { lineAuthLimiter, lineTicketLimiter };
