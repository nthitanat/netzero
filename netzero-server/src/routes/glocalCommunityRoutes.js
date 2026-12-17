const express = require('express');
const GlocalCommunityController = require('../controllers/GlocalCommunityController');
const { asyncHandler } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const { catalogQuery, catalogCommunityParams } = require('../validators/glocalCommunityValidator');

const router = express.Router();

router.get(
  '/',
  validateRequest({ query: catalogQuery }),
  asyncHandler(GlocalCommunityController.listCommunities)
);
router.get(
  '/:slug',
  validateRequest({ params: catalogCommunityParams }),
  asyncHandler(GlocalCommunityController.getCommunity)
);

module.exports = router;
