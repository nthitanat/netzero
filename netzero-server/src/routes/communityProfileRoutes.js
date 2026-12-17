const express = require('express');
const CommunityProfileController = require('../controllers/CommunityProfileController');
const { authenticateToken, authorizeRoles } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { privateNoStore } = require('../middleware/cacheControl');
const { createImageUpload } = require('../middleware/imageUpload');
const { imageOptions } = require('../middleware/imageResponse');
const { imageUploadQuota } = require('../middleware/rateLimiter');
const { validateRequest } = require('../middleware/validateRequest');
const {
  communityParams,
  communityImageParams,
  imageVersionQuery,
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
  orderBody,
  galleryOrderBody,
  imageAltBody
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

// Community images. Every upload route is the shared chain: sign-in, the per-account quota,
// params, admission (before the parser stores anything), then the parser. The public read is the only unauthenticated route: it follows the design's
// visibility rules and is served and cached like every other image.
router.get(
  '/:communityId/images/:imageId',
  privateNoStore,
  validateRequest({ params: communityImageParams, query: imageVersionQuery }),
  asyncHandler(CommunityProfileController.sendPublicImage)
);
router.options('/:communityId/images/:imageId', imageOptions);
router.post(
  '/:communityId/images/cover',
  ...signedIn,
  imageUploadQuota,
  validateRequest({ params: communityParams }),
  asyncHandler(CommunityProfileController.admitImageUpload),
  createImageUpload({
    field: 'cover',
    maxCount: 1,
    handler: CommunityProfileController.uploadCover
  })
);
router.post(
  '/:communityId/images/gallery',
  ...signedIn,
  imageUploadQuota,
  validateRequest({ params: communityParams }),
  asyncHandler(CommunityProfileController.admitGalleryUpload),
  createImageUpload({
    field: 'images',
    maxCount: 10,
    handler: CommunityProfileController.uploadGalleryImages
  })
);
router.put(
  '/:communityId/images/gallery/order',
  ...signedIn,
  validateRequest({ params: communityParams, body: galleryOrderBody }),
  asyncHandler(CommunityProfileController.reorderGallery)
);
router.patch(
  '/:communityId/images/:imageId',
  ...signedIn,
  validateRequest({ params: communityImageParams, body: imageAltBody }),
  asyncHandler(CommunityProfileController.updateImageAlt)
);
router.delete(
  '/:communityId/images/:imageId',
  ...signedIn,
  validateRequest({ params: communityImageParams }),
  asyncHandler(CommunityProfileController.deleteGalleryImage)
);
router.put(
  '/:communityId/timeline/:itemId/image',
  ...signedIn,
  imageUploadQuota,
  validateRequest({ params: timelineItemParams }),
  asyncHandler(CommunityProfileController.admitTimelineImageUpload),
  createImageUpload({
    field: 'image',
    maxCount: 1,
    handler: CommunityProfileController.uploadTimelineImage
  })
);
router.delete(
  '/:communityId/timeline/:itemId/image',
  ...signedIn,
  validateRequest({ params: timelineItemParams }),
  asyncHandler(CommunityProfileController.removeTimelineImage)
);
router.put(
  '/:communityId/videos/:videoId/thumbnail',
  ...signedIn,
  imageUploadQuota,
  validateRequest({ params: videoParams }),
  asyncHandler(CommunityProfileController.admitVideoThumbnailUpload),
  createImageUpload({
    field: 'thumbnail',
    maxCount: 1,
    handler: CommunityProfileController.uploadVideoThumbnail
  })
);
router.delete(
  '/:communityId/videos/:videoId/thumbnail',
  ...signedIn,
  validateRequest({ params: videoParams }),
  asyncHandler(CommunityProfileController.removeVideoThumbnail)
);

module.exports = router;
