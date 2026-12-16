const express = require('express');
const ProductSurveyController = require('../controllers/ProductSurveyController');
const { optionalAuth, chatRateLimit } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const { privateNoStore } = require('../middleware/cacheControl');
const {
  productIdParams,
  surveyResponseIdParams,
  surveySubmissionBody,
  surveyHistoryQuery,
  surveySubmissionHeaders
} = require('../validators/productSurveyValidator');

const router = express.Router();

router.get('/surveys/health', asyncHandler(ProductSurveyController.healthCheck));
router.get('/surveys/questions', optionalAuth, asyncHandler(ProductSurveyController.getQuestions));
router.get(
  '/surveys/:surveyResponseId',
  privateNoStore,
  optionalAuth,
  validateRequest({ params: surveyResponseIdParams }),
  asyncHandler(ProductSurveyController.getSurveyResponse)
);
router.post(
  '/:productId/surveys',
  privateNoStore,
  chatRateLimit,
  optionalAuth,
  validateRequest({
    params: productIdParams,
    body: surveySubmissionBody,
    headers: surveySubmissionHeaders
  }),
  asyncHandler(ProductSurveyController.submitSurvey)
);
router.get(
  '/:productId/surveys',
  privateNoStore,
  optionalAuth,
  validateRequest({ params: productIdParams, query: surveyHistoryQuery }),
  asyncHandler(ProductSurveyController.getSurveyHistory)
);

module.exports = router;
