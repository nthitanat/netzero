const { authorizeProductImageUpload } = require('../services/ProductService');
const { rateLimit } = require('express-rate-limit');
const { asyncHandler } = require('./errorHandler');

const productUploadAdmission = asyncHandler(async function authorizeUpload(req, res, next) {
  await authorizeProductImageUpload(
    {
      actor: req.user,
      productId: req.validated.params.id
    },
    req.executionContext
  );
  return next();
});

const productUploadQuota = rateLimit({
  windowMs: 60000,
  limit: 12,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user.userId ?? req.user.id),
  message: { success: false, message: 'Too many product uploads. Retry later.' }
});

module.exports = { productUploadAdmission, productUploadQuota };
