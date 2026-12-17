const CommunityProfileService = require('../services/CommunityProfileService');
const { sendSuccess } = require('../middleware/response');
const {
  serializeEditorPayload,
  serializeTimelineItem,
  serializeVideo,
  serializeLink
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
  reorderLinks: links.reorder
};
