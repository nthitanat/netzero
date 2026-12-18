const rateLimit = require('express-rate-limit');
const config = require('../config/env');

function createLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      message,
      retryAfter: Math.ceil(windowMs / 1000)
    }
  });
}

const apiLimiter = createLimiter({
  windowMs: config.rateLimit.apiWindowMs,
  max: config.isDevelopment ? config.rateLimit.devApiMax : config.rateLimit.apiMax,
  message: 'Too many requests from this IP, please try again later.'
});
// P20: public catalog reads have their own per-IP budget, so Glocal's server reads do not
// spend the general budget of its other calls.
const catalogLimiter = createLimiter({
  windowMs: config.rateLimit.apiWindowMs,
  max: config.rateLimit.catalogMax,
  message: 'Too many catalog requests from this IP, please try again later.'
});
// Image reads have their own per-IP budget: a page loads many images at once.
const imageLimiter = createLimiter({
  windowMs: config.rateLimit.apiWindowMs,
  max: config.rateLimit.imageMax,
  message: 'Too many image requests from this IP, please try again later.'
});
const authLimiter = createLimiter({
  windowMs: config.rateLimit.authWindowMs,
  max: config.rateLimit.authMax,
  message: 'Too many authentication attempts from this IP, please try again later.'
});

// O3: adding members by email is limited per head, which bounds probing for accounts.
const communityMemberQuota = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user.userId ?? req.user.id),
  message: { success: false, message: 'Too many member additions. Retry later.' }
});

// O3: looking an account up by email is limited per head. A profile-only member involves no
// lookup, so adding people by name is not limited.
const emailLookupQuota = (req, res, next) =>
  req.body?.email === undefined ? next() : communityMemberQuota(req, res, next);

// Image uploads of every resource share one budget per account.
const imageUploadQuota = rateLimit({
  windowMs: 60000,
  limit: 12,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user.userId ?? req.user.id),
  message: { success: false, message: 'Too many image uploads. Retry later.' }
});

// Glocal's server calls NetZero from one address with each signed-in person's own token, so
// verified Glocal-session requests are counted per account. apiAdmission sets the key.
const glocalSessionLimiter = rateLimit({
  windowMs: config.rateLimit.apiWindowMs,
  limit: config.rateLimit.glocalSessionMax,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.glocalSessionAccountId,
  message: { success: false, message: 'Too many requests from this Glocal account. Retry later.' }
});

module.exports = {
  createLimiter,
  apiLimiter,
  catalogLimiter,
  imageLimiter,
  authLimiter,
  communityMemberQuota,
  emailLookupQuota,
  imageUploadQuota,
  glocalSessionLimiter
};
