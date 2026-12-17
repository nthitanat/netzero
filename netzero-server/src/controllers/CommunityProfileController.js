const CommunityProfileService = require('../services/CommunityProfileService');
const { sendSuccess } = require('../middleware/response');
const { sendImage } = require('../middleware/imageResponse');
const {
  serializeEditorPayload,
  serializeTimelineItem,
  serializeVideo,
  serializeLink,
  serializeImageRow,
  serializeUploadedImage
} = require('./communityProfileSerializer');

// The API sends a text as { th, en }; the service takes a Thai and an English field. Only the
// sides the body carries are mapped, so a save changes only what it names, and `null` clears
// both sides.
function mapBilingual(body, key, prefix = key) {
  const value = body[key];
  if (value === undefined) return {};
  if (value === null) return { [`${prefix}Th`]: null, [`${prefix}En`]: null };
  const fields = {};
  if (value.th !== undefined) fields[`${prefix}Th`] = value.th;
  if (value.en !== undefined) fields[`${prefix}En`] = value.en;
  return fields;
}

function pick(body, names) {
  return Object.fromEntries(
    names.filter((name) => body[name] !== undefined).map((name) => [name, body[name]])
  );
}

function mapProfileUpdates(body) {
  return {
    ...mapBilingual(body, 'tagline'),
    ...mapBilingual(body, 'story'),
    ...mapBilingual(body, 'storyDetails'),
    ...mapBilingual(body, 'schedule'),
    ...pick(body, ['establishedYear', 'registrationOpen'])
  };
}

function mapTimelineFields(body) {
  return {
    ...pick(body, ['periodLabel']),
    ...mapBilingual(body, 'title'),
    ...mapBilingual(body, 'description')
  };
}

// The validator has already turned the sent address into the video's key.
function mapVideoFields(body) {
  return {
    ...(body.url !== undefined && { videoKey: body.url }),
    ...mapBilingual(body, 'title')
  };
}

function mapLinkFields(body) {
  return { ...pick(body, ['kind', 'value', 'isPublic']), ...mapBilingual(body, 'label') };
}

function sendEditorPayload(res, message, payload) {
  return sendSuccess(res, { message, data: serializeEditorPayload(payload) });
}

async function getProfile(req, res) {
  const payload = await CommunityProfileService.getProfileForEditor(
    { actor: req.user, communityId: req.validated.params.communityId },
    req.executionContext
  );
  return sendEditorPayload(res, 'Community profile retrieved successfully', payload);
}

async function updateProfile(req, res) {
  const { version, ...body } = req.validated.body;
  const payload = await CommunityProfileService.updateProfile(
    {
      actor: req.user,
      communityId: req.validated.params.communityId,
      version,
      updates: mapProfileUpdates(body)
    },
    req.executionContext
  );
  return sendEditorPayload(res, 'Community profile updated successfully', payload);
}

async function updateGlocalSettings(req, res) {
  const payload = await CommunityProfileService.updateGlocalSettings(
    {
      actor: req.user,
      communityId: req.validated.params.communityId,
      ...pick(req.validated.body, ['glocalStatus', 'isFeatured', 'glocalOrder'])
    },
    req.executionContext
  );
  return sendEditorPayload(res, 'Glocal settings updated successfully', payload);
}

// The four operations of an ordered item list have one shape; each resource names its own.
function itemHandlers({ service, serialize, idParam, mapFields, label }) {
  const input = (req) => ({ actor: req.user, communityId: req.validated.params.communityId });
  return {
    async create(req, res) {
      const item = await CommunityProfileService[service.create](
        { ...input(req), data: mapFields(req.validated.body) },
        req.executionContext
      );
      return sendSuccess(res, {
        message: `${label} created successfully`,
        data: serialize(item),
        statusCode: 201
      });
    },
    async update(req, res) {
      const item = await CommunityProfileService[service.update](
        {
          ...input(req),
          [idParam]: req.validated.params[idParam],
          updates: mapFields(req.validated.body)
        },
        req.executionContext
      );
      return sendSuccess(res, { message: `${label} updated successfully`, data: serialize(item) });
    },
    async remove(req, res) {
      await CommunityProfileService[service.remove](
        { ...input(req), [idParam]: req.validated.params[idParam] },
        req.executionContext
      );
      return sendSuccess(res, { message: `${label} deleted successfully` });
    },
    async reorder(req, res) {
      const items = await CommunityProfileService[service.reorder](
        { ...input(req), ids: req.validated.body.ids },
        req.executionContext
      );
      return sendSuccess(res, {
        message: `${label} order updated successfully`,
        data: items.map(serialize),
        count: items.length
      });
    }
  };
}

const timeline = itemHandlers({
  service: {
    create: 'createTimelineItem',
    update: 'updateTimelineItem',
    remove: 'deleteTimelineItem',
    reorder: 'reorderTimeline'
  },
  serialize: serializeTimelineItem,
  idParam: 'itemId',
  mapFields: mapTimelineFields,
  label: 'Timeline item'
});
const videos = itemHandlers({
  service: {
    create: 'createVideo',
    update: 'updateVideo',
    remove: 'deleteVideo',
    reorder: 'reorderVideos'
  },
  serialize: serializeVideo,
  idParam: 'videoId',
  mapFields: mapVideoFields,
  label: 'Video'
});
const links = itemHandlers({
  service: {
    create: 'createLink',
    update: 'updateLink',
    remove: 'deleteLink',
    reorder: 'reorderLinks'
  },
  serialize: serializeLink,
  idParam: 'linkId',
  mapFields: mapLinkFields,
  label: 'Link'
});

// ---- Images ----

// Admission runs before the multipart parser stores anything. One handler per kind of image, so
// the route says what it stores: the gallery's count and an item's existence are checked here.
function admission(role) {
  return async function admitUpload(req, res, next) {
    const { communityId, itemId, videoId } = req.validated.params;
    await CommunityProfileService.authorizeCommunityImageUpload(
      { actor: req.user, communityId, role, ownerId: itemId ?? videoId },
      req.executionContext
    );
    return next();
  };
}

function uploadedFiles(req) {
  return req.files ?? (req.file ? [req.file] : []);
}

async function uploadCover(req, res) {
  const { communityId } = req.validated.params;
  const { image, file } = await CommunityProfileService.uploadCover(
    { actor: req.user, communityId, files: uploadedFiles(req) },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Community cover uploaded successfully',
    data: { communityId, ...serializeUploadedImage(image, file) }
  });
}

async function uploadGalleryImages(req, res) {
  const { communityId } = req.validated.params;
  const results = await CommunityProfileService.uploadGalleryImages(
    { actor: req.user, communityId, files: uploadedFiles(req) },
    req.executionContext
  );
  const files = results.map(({ image, file }) => serializeUploadedImage(image, file));
  return sendSuccess(res, {
    message: 'Community gallery images uploaded successfully',
    data: { communityId, files, totalFiles: files.length }
  });
}

async function reorderGallery(req, res) {
  const images = await CommunityProfileService.reorderGallery(
    {
      actor: req.user,
      communityId: req.validated.params.communityId,
      imageIds: req.validated.body.imageIds
    },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Gallery order updated successfully',
    data: images.map(serializeImageRow),
    count: images.length
  });
}

async function updateImageAlt(req, res) {
  const { communityId, imageId } = req.validated.params;
  const image = await CommunityProfileService.updateImageAlt(
    { actor: req.user, communityId, imageId, updates: mapBilingual(req.validated.body, 'alt') },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Image alt text updated successfully',
    data: serializeImageRow(image)
  });
}

async function deleteGalleryImage(req, res) {
  const { communityId, imageId } = req.validated.params;
  await CommunityProfileService.deleteGalleryImage(
    { actor: req.user, communityId, imageId },
    req.executionContext
  );
  return sendSuccess(res, { message: 'Image deleted successfully' });
}

// The two item images answer alike: the stored image and the item it now belongs to.
function itemImageHandlers({ service, idParam, serializeItem, label }) {
  return {
    async upload(req, res) {
      const { communityId } = req.validated.params;
      const { image, file, item } = await CommunityProfileService[service.upload](
        {
          actor: req.user,
          communityId,
          [idParam]: req.validated.params[idParam],
          files: uploadedFiles(req)
        },
        req.executionContext
      );
      return sendSuccess(res, {
        message: `${label} image uploaded successfully`,
        data: { communityId, ...serializeUploadedImage(image, file), item: serializeItem(item) }
      });
    },
    async remove(req, res) {
      const item = await CommunityProfileService[service.remove](
        {
          actor: req.user,
          communityId: req.validated.params.communityId,
          [idParam]: req.validated.params[idParam]
        },
        req.executionContext
      );
      return sendSuccess(res, {
        message: `${label} image removed successfully`,
        data: serializeItem(item)
      });
    }
  };
}

const timelineImage = itemImageHandlers({
  service: { upload: 'uploadTimelineImage', remove: 'removeTimelineImage' },
  idParam: 'itemId',
  serializeItem: serializeTimelineItem,
  label: 'Timeline item'
});
const videoThumbnail = itemImageHandlers({
  service: { upload: 'uploadVideoThumbnail', remove: 'removeVideoThumbnail' },
  idParam: 'videoId',
  serializeItem: serializeVideo,
  label: 'Video thumbnail'
});

// Public and cacheable, so the 404 for a missing, hidden or archived image is set no-store first
// and `sendImage` replaces it with the public cache header only when it serves a file.
async function sendPublicImage(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  const { communityId, imageId } = req.validated.params;
  const image = await CommunityProfileService.getPublicImage(
    { communityId, imageId },
    req.executionContext
  );
  req.executionContext?.signal?.throwIfAborted();
  return sendImage(res, next, { image, missingMessage: 'Image file not found' });
}

module.exports = {
  getProfile,
  updateProfile,
  updateGlocalSettings,
  createTimelineItem: timeline.create,
  updateTimelineItem: timeline.update,
  deleteTimelineItem: timeline.remove,
  reorderTimeline: timeline.reorder,
  createVideo: videos.create,
  updateVideo: videos.update,
  deleteVideo: videos.remove,
  reorderVideos: videos.reorder,
  createLink: links.create,
  updateLink: links.update,
  deleteLink: links.remove,
  reorderLinks: links.reorder,
  admitImageUpload: admission('cover'),
  admitGalleryUpload: admission('gallery'),
  admitTimelineImageUpload: admission('timeline'),
  admitVideoThumbnailUpload: admission('video_thumbnail'),
  uploadCover,
  uploadGalleryImages,
  reorderGallery,
  updateImageAlt,
  deleteGalleryImage,
  uploadTimelineImage: timelineImage.upload,
  removeTimelineImage: timelineImage.remove,
  uploadVideoThumbnail: videoThumbnail.upload,
  removeVideoThumbnail: videoThumbnail.remove,
  sendPublicImage
};
