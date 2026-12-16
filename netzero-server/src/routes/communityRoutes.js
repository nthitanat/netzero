const express = require('express');
const CommunityController = require('../controllers/CommunityController');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { privateNoStore } = require('../middleware/cacheControl');
const { communityMemberQuota } = require('../middleware/rateLimiter');
const { validateRequest } = require('../middleware/validateRequest');
const {
  communityIdParams,
  memberParams,
  communitySlugParams,
  communityPageQuery,
  createCommunityBody,
  updateCommunityBody,
  addMemberBody,
  updateMemberBody
} = require('../validators/communityValidator');

const router = express.Router();
const signedIn = [privateNoStore, authenticateToken];
const adminOnly = [...signedIn, authorizeRoles('admin')];

router.get(
  '/',
  validateRequest({ query: communityPageQuery }),
  asyncHandler(CommunityController.listCommunities)
);
router.get('/my', ...signedIn, asyncHandler(CommunityController.listMyCommunities));
// Two path segments keep this out of the community slug space (`/:slug`).
router.get(
  '/admin/list',
  ...adminOnly,
  validateRequest({ query: communityPageQuery }),
  asyncHandler(CommunityController.listAllCommunities)
);
router.post(
  '/',
  ...adminOnly,
  validateRequest({ body: createCommunityBody }),
  asyncHandler(CommunityController.createCommunity)
);
router.patch(
  '/:communityId',
  ...adminOnly,
  validateRequest({ params: communityIdParams, body: updateCommunityBody }),
  asyncHandler(CommunityController.updateCommunity)
);
router.get(
  '/:communityId/members',
  ...signedIn,
  validateRequest({ params: communityIdParams }),
  asyncHandler(CommunityController.listMembers)
);
router.post(
  '/:communityId/members',
  ...signedIn,
  communityMemberQuota,
  validateRequest({ params: communityIdParams, body: addMemberBody }),
  asyncHandler(CommunityController.addMember)
);
router.patch(
  '/:communityId/members/:userId',
  ...signedIn,
  validateRequest({ params: memberParams, body: updateMemberBody }),
  asyncHandler(CommunityController.updateMember)
);
router.delete(
  '/:communityId/members/:userId',
  ...signedIn,
  validateRequest({ params: memberParams }),
  asyncHandler(CommunityController.removeMember)
);
router.get(
  '/:slug',
  validateRequest({ params: communitySlugParams }),
  asyncHandler(CommunityController.getCommunityBySlug)
);

module.exports = router;
