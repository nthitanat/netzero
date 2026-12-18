const express = require('express');
const LineController = require('../controllers/LineController');
const { authenticateToken } = require('../middleware/auth');
const { noStore, requireAuthJson } = require('../middleware/authTransport');
const { lineTicketLimiter } = require('../middleware/lineRateLimits');
const { asyncHandler } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const { contactBody, orderTicketCheckBody } = require('../validators/lineValidator');

const router = express.Router();

router.use(noStore);
router.put(
  '/me/contact',
  requireAuthJson,
  authenticateToken,
  validateRequest({ body: contactBody }),
  asyncHandler(LineController.updateContact)
);
// Before LINE sign-in: the LIFF page proves who opened it with the LINE ID token (design 6.10).
router.post(
  '/order-tickets/check',
  requireAuthJson,
  lineTicketLimiter,
  validateRequest({ body: orderTicketCheckBody }),
  asyncHandler(LineController.checkOrderTicket)
);

module.exports = router;
