const express = require('express');
const GlocalController = require('../controllers/GlocalController');
const {
  authenticateToken,
  authorizeRoles,
  authenticateSurveyMonkeyWebhook
} = require('../middleware/auth');
const { privateNoStore } = require('../middleware/cacheControl');
const { asyncHandler } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const {
  checkinIdParams,
  verifyCheckinBody,
  checkinFilters,
  createCheckinBody,
  updateCheckinBody,
  webhookBody
} = require('../validators/glocalCheckinValidator');

const router = express.Router();
const adminOnly = [privateNoStore, authenticateToken, authorizeRoles('admin')];
const providerJson = express.json({ type: 'application/*+json', limit: '32kb' });

router.post(
  '/survey-checkins/verify',
  privateNoStore,
  validateRequest({ body: verifyCheckinBody }),
  asyncHandler(GlocalController.verifyCheckin)
);
router.get(
  '/survey-checkins',
  ...adminOnly,
  validateRequest({ query: checkinFilters }),
  asyncHandler(GlocalController.listCheckins)
);
router.get(
  '/survey-checkins/:id',
  ...adminOnly,
  validateRequest({ params: checkinIdParams }),
  asyncHandler(GlocalController.getCheckinById)
);
router.post(
  '/survey-checkins',
  ...adminOnly,
  validateRequest({ body: createCheckinBody }),
  asyncHandler(GlocalController.createCheckin)
);
router.patch(
  '/survey-checkins/:id',
  ...adminOnly,
  validateRequest({ params: checkinIdParams, body: updateCheckinBody }),
  asyncHandler(GlocalController.updateCheckin)
);
router.delete(
  '/survey-checkins/:id',
  ...adminOnly,
  validateRequest({ params: checkinIdParams }),
  asyncHandler(GlocalController.deleteCheckin)
);
router.head('/webhooks/surveymonkey', privateNoStore, GlocalController.checkWebhookDelivery);
router.post(
  '/webhooks/surveymonkey',
  privateNoStore,
  authenticateSurveyMonkeyWebhook,
  providerJson,
  validateRequest({ body: webhookBody }),
  asyncHandler(GlocalController.receiveWebhook)
);

module.exports = router;
