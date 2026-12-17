const express = require('express');
const CommunityController = require('../controllers/CommunityController');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { privateNoStore } = require('../middleware/cacheControl');
const { createImageUpload } = require('../middleware/imageUpload');
const { communityMemberQuota, imageUploadQuota } = require('../middleware/rateLimiter');
const { validateRequest } = require('../middleware/validateRequest');
const {
  communityIdParams,
  memberParams,
  communitySlugParams,
  communityPageQuery,
  createCommunityBody,
  updateCommunityBody,
  addMemberBody,
  updateMemberBody,
  linkAccountBody
} = require('../validators/communityValidator');

const router = express.Router();
const signedIn = [privateNoStore, authenticateToken];
const adminOnly = [...signedIn, authorizeRoles('admin')];
// O3: looking an account up by email is limited per head. A profile-only member involves no
// lookup, so adding people by name is not limited.
const emailLookupQuota = (req, res, next) =>
  req.body?.email === undefined ? next() : communityMemberQuota(req, res, next);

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
  emailLookupQuota,
  validateRequest({ params: communityIdParams, body: addMemberBody }),
  asyncHandler(CommunityController.addMember)
);
router.patch(
  '/:communityId/members/:memberId',
  ...signedIn,
  validateRequest({ params: memberParams, body: updateMemberBody }),
  asyncHandler(CommunityController.updateMember)
);
router.delete(
  '/:communityId/members/:memberId',
  ...signedIn,
  validateRequest({ params: memberParams }),
  asyncHandler(CommunityController.removeMember)
);
router.put(
  '/:communityId/members/:memberId/account',
  ...signedIn,
  emailLookupQuota,
  validateRequest({ params: memberParams, body: linkAccountBody }),
  asyncHandler(CommunityController.linkMemberAccount)
);
router.delete(
  '/:communityId/members/:memberId/account',
  ...signedIn,
  validateRequest({ params: memberParams }),
  asyncHandler(CommunityController.unlinkMemberAccount)
);
router.get(
  '/:communityId/members/:memberId/photo',
  ...signedIn,
  validateRequest({ params: memberParams }),
  asyncHandler(CommunityController.getMemberPhoto)
);
router.put(
  '/:communityId/members/:memberId/photo',
  privateNoStore,
  authenticateToken,
  imageUploadQuota,
  validateRequest({ params: memberParams }),
  asyncHandler(CommunityController.admitMemberPhotoUpload),
  createImageUpload({ field: 'photo', maxCount: 1, handler: CommunityController.uploadMemberPhoto })
);
router.delete(
  '/:communityId/members/:memberId/photo',
  ...signedIn,
  validateRequest({ params: memberParams }),
  asyncHandler(CommunityController.removeMemberPhoto)
);
router.get(
  '/:slug',
  validateRequest({ params: communitySlugParams }),
  asyncHandler(CommunityController.getCommunityBySlug)
);

module.exports = router;
