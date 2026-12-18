const express = require('express');
const LineController = require('../controllers/LineController');
const { authenticateToken } = require('../middleware/auth');
const { noStore, requireAuthJson } = require('../middleware/authTransport');
const { asyncHandler } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const { contactBody } = require('../validators/lineValidator');

const router = express.Router();

router.use(noStore);
router.put(
  '/me/contact',
  requireAuthJson,
  authenticateToken,
  validateRequest({ body: contactBody }),
  asyncHandler(LineController.updateContact)
);

module.exports = router;
