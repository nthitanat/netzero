const express = require('express');
const LineWebhookController = require('../controllers/LineWebhookController');
const { getLineWebhookVerifier } = require('../config/lineRuntime');
const { createLineWebhookTransport } = require('../middleware/lineWebhookTransport');
const { lineWebhookLimiter } = require('../middleware/lineRateLimits');
const { asyncHandler } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const { webhookBody } = require('../validators/lineWebhookValidator');

const router = express.Router();
const lineWebhookTransport = createLineWebhookTransport({ getVerifier: getLineWebhookVerifier });

// Mounted before the global JSON parser: the signature covers the raw bytes (design 6.6). The
// webhook's own budget is spent only after the signature check, so forged calls cannot use it up.
router.post(
  '/',
  lineWebhookTransport,
  lineWebhookLimiter,
  validateRequest({ body: webhookBody }),
  asyncHandler(LineWebhookController.receive)
);
// The feature is off: the transport skips here, and the delivery is answered 200 and ignored.
router.post('/', lineWebhookLimiter, asyncHandler(LineWebhookController.ignore));

module.exports = router;
