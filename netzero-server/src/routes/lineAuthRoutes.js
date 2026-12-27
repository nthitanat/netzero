const express = require('express');
const LineAuthController = require('../controllers/LineAuthController');
const { authenticateToken } = require('../middleware/auth');
const { noStore, requireAuthJson } = require('../middleware/authTransport');
const { authLimiter } = require('../middleware/rateLimiter');
const { lineAuthLimiter } = require('../middleware/lineRateLimits');
const { asyncHandler } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const {
  idTokenBody,
  accountBody,
  connectBody,
  undoBody,
  unlinkBody
} = require('../validators/lineAuthValidator');

const router = express.Router();

router.use(noStore);
router.post(
  '/session',
  requireAuthJson,
  lineAuthLimiter,
  validateRequest({ body: idTokenBody }),
  asyncHandler(LineAuthController.session)
);
router.post(
  '/account',
  requireAuthJson,
  lineAuthLimiter,
  validateRequest({ body: accountBody }),
  asyncHandler(LineAuthController.account)
);
router.post(
  '/link',
  requireAuthJson,
  lineAuthLimiter,
  authenticateToken,
  validateRequest({ body: connectBody }),
  asyncHandler(LineAuthController.connect)
);
router.post(
  '/link/undo',
  requireAuthJson,
  lineAuthLimiter,
  validateRequest({ body: undoBody }),
  asyncHandler(LineAuthController.undo)
);
router.get('/link', authenticateToken, asyncHandler(LineAuthController.status));
router.post(
  '/unlink',
  requireAuthJson,
  authLimiter,
  authenticateToken,
  validateRequest({ body: unlinkBody }),
  asyncHandler(LineAuthController.unlink)
);

module.exports = router;
