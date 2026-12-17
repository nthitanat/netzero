const express = require('express');
const CommunityProfileController = require('../controllers/CommunityProfileController');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { privateNoStore } = require('../middleware/cacheControl');
const { validateRequest } = require('../middleware/validateRequest');
const {
  communityParams,
  timelineItemParams,
  videoParams,
  linkParams,
  profileBody,
  glocalBody,
  timelineCreateBody,
  timelineUpdateBody,
  videoCreateBody,
  videoUpdateBody,
  linkCreateBody,
  linkUpdateBody,
  orderBody
} = require('../validators/communityProfileValidator');

// Profile editing for the heads of a community and admins (U6). Every route is signed in and
// private; who may edit which community is decided by the service, inside its transaction.
// Mounted before communityRoutes: its `/:slug` takes one path segment, these take more.
const router = express.Router();
const signedIn = [privateNoStore, authenticateToken];

router.get(
  '/:communityId/profile',
  ...signedIn,
  validateRequest({ params: communityParams }),
  asyncHandler(CommunityProfileController.getProfile)
);
router.patch(
  '/:communityId/profile',
  ...signedIn,
  validateRequest({ params: communityParams, body: profileBody }),
  asyncHandler(CommunityProfileController.updateProfile)
);
// Publication settings stay with admins; the service refuses anyone else as well.
router.patch(
  '/:communityId/glocal',
  ...signedIn,
  authorizeRoles('admin'),
  validateRequest({ params: communityParams, body: glocalBody }),
  asyncHandler(CommunityProfileController.updateGlocalSettings)
);

router.post(
  '/:communityId/timeline',
  ...signedIn,
  validateRequest({ params: communityParams, body: timelineCreateBody }),
  asyncHandler(CommunityProfileController.createTimelineItem)
);
router.put(
  '/:communityId/timeline/order',
  ...signedIn,
  validateRequest({ params: communityParams, body: orderBody }),
  asyncHandler(CommunityProfileController.reorderTimeline)
);
router.patch(
  '/:communityId/timeline/:itemId',
  ...signedIn,
  validateRequest({ params: timelineItemParams, body: timelineUpdateBody }),
  asyncHandler(CommunityProfileController.updateTimelineItem)
);
router.delete(
  '/:communityId/timeline/:itemId',
  ...signedIn,
  validateRequest({ params: timelineItemParams }),
  asyncHandler(CommunityProfileController.deleteTimelineItem)
);

router.post(
  '/:communityId/videos',
  ...signedIn,
  validateRequest({ params: communityParams, body: videoCreateBody }),
  asyncHandler(CommunityProfileController.createVideo)
);
router.put(
  '/:communityId/videos/order',
  ...signedIn,
  validateRequest({ params: communityParams, body: orderBody }),
  asyncHandler(CommunityProfileController.reorderVideos)
);
router.patch(
  '/:communityId/videos/:videoId',
  ...signedIn,
  validateRequest({ params: videoParams, body: videoUpdateBody }),
  asyncHandler(CommunityProfileController.updateVideo)
);
router.delete(
  '/:communityId/videos/:videoId',
  ...signedIn,
  validateRequest({ params: videoParams }),
  asyncHandler(CommunityProfileController.deleteVideo)
);

router.post(
  '/:communityId/links',
  ...signedIn,
  validateRequest({ params: communityParams, body: linkCreateBody }),
  asyncHandler(CommunityProfileController.createLink)
);
router.put(
  '/:communityId/links/order',
  ...signedIn,
  validateRequest({ params: communityParams, body: orderBody }),
  asyncHandler(CommunityProfileController.reorderLinks)
);
router.patch(
  '/:communityId/links/:linkId',
  ...signedIn,
  validateRequest({ params: linkParams, body: linkUpdateBody }),
  asyncHandler(CommunityProfileController.updateLink)
);
router.delete(
  '/:communityId/links/:linkId',
  ...signedIn,
  validateRequest({ params: linkParams }),
  asyncHandler(CommunityProfileController.deleteLink)
);

module.exports = router;
