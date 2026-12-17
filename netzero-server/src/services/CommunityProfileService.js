const config = require('../config/env');
const Community = require('../models/Community');
const CommunityProfile = require('../models/CommunityProfile');
const CommunityImage = require('../models/CommunityImage');
const CommunityTimelineItem = require('../models/CommunityTimelineItem');
const CommunityVideo = require('../models/CommunityVideo');
const CommunityLink = require('../models/CommunityLink');
const { withTransaction, withDatabaseRead } = require('../config/database');
const { applicationError } = require('../errors/applicationError');
const { validateLinkValue, defaultIsPublic } = require('../utils/communityLinks');
const { getCommunityRole, assertCanEditProfile } = require('./CommunityAccessService');
const { recordImageRetirement } = require('./ImageRetirementService');

const STALE_VERSION_MESSAGE = 'This page was changed by someone else';
const NOT_PUBLISHABLE_MESSAGE = 'A published page needs a tagline, a story and a cover';
const PROFILE_TEXT_FIELDS = Object.freeze([
  'taglineTh',
  'taglineEn',
  'storyTh',
  'storyEn',
  'storyDetailsTh',
  'storyDetailsEn',
  'scheduleTh',
  'scheduleEn'
]);

function actorId(actor) {
  return actor.userId ?? actor.id;
}

function isAdmin(actor) {
  return actor.role === 'admin';
}

// A blank text is no text. Undefined stays undefined: the caller did not send that field.
function cleanText(value) {
  return typeof value === 'string' ? value.trim() || null : value;
}

function cleanFields(fields, names) {
  const cleaned = { ...fields };
  for (const name of names) {
    if (name in cleaned) cleaned[name] = cleanText(cleaned[name]);
  }
  return cleaned;
}

function requireText(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw applicationError('VALIDATION', `${label} is required`);
  }
}

const DEFAULT_PROFILE = Object.freeze({
  taglineTh: null,
  taglineEn: null,
  storyTh: null,
  storyEn: null,
  storyDetailsTh: null,
  storyDetailsEn: null,
  scheduleTh: null,
  scheduleEn: null,
  establishedYear: null,
  registrationOpen: false,
  glocalStatus: 'draft',
  publishedAt: null,
  isFeatured: false,
  glocalOrder: 0
});

// A row that no content edit has touched is the same page as no row at all (the row is created
// by the first write of any kind, a timeline item for instance). Both read as version 0, so an
// editor who loaded the page before that write can still save it once.
function isPristine(profile) {
  return (
    profile.version === 1 &&
    PROFILE_TEXT_FIELDS.every((name) => profile[name] === null || profile[name] === undefined) &&
    (profile.establishedYear ?? null) === null &&
    !profile.registrationOpen
  );
}

function presentProfile(profile) {
  if (!profile) return { ...DEFAULT_PROFILE, version: 0 };
  return { ...profile, version: isPristine(profile) ? 0 : profile.version };
}

function imageFor({ communityId, imageId }, { tx }) {
  return imageId ? CommunityImage.findById({ communityId, imageId }, { tx }) : null;
}

async function withTimelineImage(item, { tx }) {
  const image = await imageFor({ communityId: item.communityId, imageId: item.imageId }, { tx });
  return { ...item, image: image ?? null };
}

async function withVideoThumbnail(video, { tx }) {
  const thumbnail = await imageFor(
    { communityId: video.communityId, imageId: video.thumbnailImageId },
    { tx }
  );
  return { ...video, thumbnail: thumbnail ?? null };
}

// Everything the editor shows, read inside the caller's transaction.
async function loadEditorPayload({ community, communityId }, { tx }) {
  const [profile, allImages, timeline, videos, links] = await Promise.all([
    CommunityProfile.findByCommunityId(communityId, { tx }),
    CommunityImage.listForCommunity(communityId, { tx }),
    CommunityTimelineItem.list(communityId, { tx }),
    CommunityVideo.list(communityId, { tx }),
    CommunityLink.list(communityId, { tx })
  ]);
  const imagesById = new Map(allImages.map((image) => [image.imageId, image]));
  return {
    community,
    profile: presentProfile(profile),
    images: allImages.filter((image) => image.role !== 'person'),
    timeline: timeline.map((item) => ({ ...item, image: imagesById.get(item.imageId) ?? null })),
    videos: videos.map((video) => ({
      ...video,
      thumbnail: imagesById.get(video.thumbnailImageId) ?? null
    })),
    links
  };
}

// Reading the editor page: an admin, or an active head (an archived community stays readable).
async function getProfileForEditor({ actor, communityId }, context) {
  return withDatabaseRead(async (tx) => {
    const community = await Community.findById(communityId, { tx });
    if (!community) throw applicationError('NOT_FOUND', 'Community not found');
    if (!isAdmin(actor) && (await getCommunityRole({ actor, communityId }, { tx })) !== 'head') {
      throw applicationError('FORBIDDEN', 'Not allowed in this community');
    }
    return loadEditorPayload({ community, communityId }, { tx });
  }, context);
}

// Every write takes the same locks in the same order: the community FOR SHARE and the actor's
// member row (inside the rights check), then the profile row FOR UPDATE, which serializes all
// writers of one page. The row is created first, so two first writes queue on it instead of on
// a gap. Image rows are locked after this, never before.
async function lockForWrite({ actor, communityId }, { tx }) {
  const community = await assertCanEditProfile({ actor, communityId }, { tx });
  await CommunityProfile.insertDefault(communityId, { tx });
  const profile = await CommunityProfile.findByCommunityId(communityId, { tx, lock: 'update' });
  return { community, profile };
}

function withWriteLock(input, context, work) {
  return withTransaction(async (tx) => {
    const locked = await lockForWrite(input, { tx });
    return work({ ...locked, tx });
  }, context);
}

async function updateProfile({ actor, communityId, version, updates }, context) {
  return withWriteLock({ actor, communityId }, context, async ({ community, profile, tx }) => {
    if (version !== presentProfile(profile).version) {
      throw applicationError('CONFLICT', STALE_VERSION_MESSAGE);
    }
    const cleaned = cleanFields(updates, PROFILE_TEXT_FIELDS);
    // A published page keeps its tagline and story: a save cannot empty either.
    if (profile.glocalStatus === 'published') {
      const result = { ...profile, ...cleaned };
      if (
        !hasText(result.taglineTh, result.taglineEn) ||
        !hasText(result.storyTh, result.storyEn)
      ) {
        throw applicationError('CONFLICT', NOT_PUBLISHABLE_MESSAGE);
      }
    }
    const didUpdate = await CommunityProfile.update(
      {
        communityId,
        expectedVersion: profile.version,
        updates: cleaned,
        updatedBy: actorId(actor)
      },
      { tx }
    );
    if (!didUpdate) throw applicationError('CONFLICT', STALE_VERSION_MESSAGE);
    return loadEditorPayload({ community, communityId }, { tx });
  });
}

function hasText(...values) {
  return values.some((value) => typeof value === 'string' && value.trim() !== '');
}

// C15. The cover row is read FOR SHARE after the profile row is locked (the lock order), so it
// cannot be removed before this transaction ends.
async function assertPublishable({ communityId, profile }, { tx }) {
  const covers = await CommunityImage.findCover([communityId], { tx, lock: 'share' });
  if (
    !hasText(profile.taglineTh, profile.taglineEn) ||
    !hasText(profile.storyTh, profile.storyEn) ||
    covers.length === 0
  ) {
    throw applicationError('CONFLICT', NOT_PUBLISHABLE_MESSAGE);
  }
}

// U6: publishing, featured and sidebar order stay with admins; a head gets 403.
async function updateGlocalSettings(
  { actor, communityId, glocalStatus, isFeatured, glocalOrder },
  context
) {
  if (!isAdmin(actor)) {
    throw applicationError('FORBIDDEN', 'Only an admin can change Glocal settings');
  }
  return withWriteLock({ actor, communityId }, context, async ({ community, profile, tx }) => {
    if (glocalStatus === 'published') await assertPublishable({ communityId, profile }, { tx });
    await CommunityProfile.setGlocal(
      { communityId, glocalStatus, isFeatured, glocalOrder, actorId: actorId(actor) },
      { tx }
    );
    return loadEditorPayload({ community, communityId }, { tx });
  });
}

// An image row that nothing references any more, and its file when retirement is on. Called
// after the owning item row is deleted (the foreign key refuses otherwise). The profile row is
// already locked, so the lock order holds. Only an image of the item's own role is removed; any
// other row is left alone, as the item no longer points at it.
async function removeItemImage({ communityId, imageId, role }, { tx }) {
  if (!imageId) return;
  const image = await CommunityImage.findById({ communityId, imageId }, { tx, lock: 'update' });
  if (!image || image.role !== role) return;
  await CommunityImage.deleteById({ communityId, imageId }, { tx });
  if (config.communityImages.retirementEnabled) {
    await recordImageRetirement(
      { resource: 'community', resourceId: communityId, relativePath: image.relativePath },
      { tx }
    );
  }
}

function sameIdSet(currentIds, ids) {
  return (
    new Set(ids).size === ids.length &&
    ids.length === currentIds.length &&
    currentIds.every((id) => ids.includes(id))
  );
}

async function reorderItems({ model, label }, { communityId, ids }, { tx }) {
  const current = await model.list(communityId, { tx });
  if (
    !sameIdSet(
      current.map((item) => item.id),
      ids
    )
  ) {
    throw applicationError('CONFLICT', `The order must list every ${label} exactly once`);
  }
  await model.reorder({ communityId, ids }, { tx });
  return model.list(communityId, { tx });
}

async function requireItem(model, { communityId, id, label }, { tx }) {
  const item = await model.findById({ communityId, id }, { tx });
  if (!item) throw applicationError('NOT_FOUND', `${label} not found`);
  return item;
}

function isDuplicate(error) {
  return error.code === 'ER_DUP_ENTRY';
}

const TIMELINE_TEXT_FIELDS = [
  'periodLabel',
  'titleTh',
  'titleEn',
  'descriptionTh',
  'descriptionEn'
];

function assertTimelineFields(fields, { isCreate }) {
  for (const [name, label] of [
    ['periodLabel', 'The period'],
    ['titleTh', 'The Thai title']
  ]) {
    if (isCreate || name in fields) requireText(fields[name], label);
  }
}

async function createTimelineItem({ actor, communityId, data }, context) {
  const fields = cleanFields(data, TIMELINE_TEXT_FIELDS);
  assertTimelineFields(fields, { isCreate: true });
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    const id = await CommunityTimelineItem.insert({ communityId, ...fields }, { tx });
    return withTimelineImage(await CommunityTimelineItem.findById({ communityId, id }, { tx }), {
      tx
    });
  });
}

async function updateTimelineItem({ actor, communityId, itemId, updates }, context) {
  const fields = cleanFields(updates, TIMELINE_TEXT_FIELDS);
  assertTimelineFields(fields, { isCreate: false });
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    const target = { communityId, id: itemId, label: 'Timeline item' };
    await requireItem(CommunityTimelineItem, target, { tx });
    await CommunityTimelineItem.update({ communityId, id: itemId, updates: fields }, { tx });
    return withTimelineImage(await requireItem(CommunityTimelineItem, target, { tx }), { tx });
  });
}

async function deleteTimelineItem({ actor, communityId, itemId }, context) {
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    const item = await requireItem(
      CommunityTimelineItem,
      { communityId, id: itemId, label: 'Timeline item' },
      { tx }
    );
    await CommunityTimelineItem.deleteById({ communityId, id: itemId }, { tx });
    await removeItemImage({ communityId, imageId: item.imageId, role: 'timeline' }, { tx });
  });
}

async function reorderTimeline({ actor, communityId, ids }, context) {
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    const items = await reorderItems(
      { model: CommunityTimelineItem, label: 'timeline item' },
      { communityId, ids },
      { tx }
    );
    return Promise.all(items.map((item) => withTimelineImage(item, { tx })));
  });
}

const VIDEO_TEXT_FIELDS = ['titleTh', 'titleEn'];

async function createVideo({ actor, communityId, data }, context) {
  const fields = cleanFields(data, VIDEO_TEXT_FIELDS);
  requireText(fields.titleTh, 'The Thai title');
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    let id;
    try {
      id = await CommunityVideo.insert({ communityId, ...fields }, { tx });
    } catch (error) {
      if (isDuplicate(error)) {
        throw applicationError('CONFLICT', 'This video is already on the page', { cause: error });
      }
      throw error;
    }
    return withVideoThumbnail(await CommunityVideo.findById({ communityId, id }, { tx }), { tx });
  });
}

async function updateVideo({ actor, communityId, videoId, updates }, context) {
  const fields = cleanFields(updates, VIDEO_TEXT_FIELDS);
  if ('titleTh' in fields) requireText(fields.titleTh, 'The Thai title');
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    const target = { communityId, id: videoId, label: 'Video' };
    await requireItem(CommunityVideo, target, { tx });
    try {
      await CommunityVideo.update({ communityId, id: videoId, updates: fields }, { tx });
    } catch (error) {
      if (isDuplicate(error)) {
        throw applicationError('CONFLICT', 'This video is already on the page', { cause: error });
      }
      throw error;
    }
    return withVideoThumbnail(await requireItem(CommunityVideo, target, { tx }), { tx });
  });
}

async function deleteVideo({ actor, communityId, videoId }, context) {
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    const video = await requireItem(
      CommunityVideo,
      { communityId, id: videoId, label: 'Video' },
      { tx }
    );
    await CommunityVideo.deleteById({ communityId, id: videoId }, { tx });
    await removeItemImage(
      { communityId, imageId: video.thumbnailImageId, role: 'video_thumbnail' },
      { tx }
    );
  });
}

async function reorderVideos({ actor, communityId, ids }, context) {
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    const videos = await reorderItems(
      { model: CommunityVideo, label: 'video' },
      { communityId, ids },
      { tx }
    );
    return Promise.all(videos.map((video) => withVideoThumbnail(video, { tx })));
  });
}

const LINK_TEXT_FIELDS = ['value', 'labelTh', 'labelEn'];

function assertLink({ kind, value }) {
  const problem = validateLinkValue(kind, value);
  if (problem) throw applicationError('VALIDATION', `Link ${problem}`);
}

async function createLink({ actor, communityId, data }, context) {
  const fields = cleanFields(data, LINK_TEXT_FIELDS);
  assertLink(fields);
  const isPublic = fields.isPublic ?? defaultIsPublic(fields.kind);
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    const id = await CommunityLink.insert({ communityId, ...fields, isPublic }, { tx });
    return CommunityLink.findById({ communityId, id }, { tx });
  });
}

async function updateLink({ actor, communityId, linkId, updates }, context) {
  const fields = cleanFields(updates, LINK_TEXT_FIELDS);
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    const target = { communityId, id: linkId, label: 'Link' };
    const link = await requireItem(CommunityLink, target, { tx });
    // The stored kind and value are checked together with what the request changes.
    assertLink({ kind: fields.kind ?? link.kind, value: fields.value ?? link.value });
    // C9: a link that becomes a phone or an email is private unless the request says otherwise.
    if (fields.kind !== undefined && fields.kind !== link.kind && fields.isPublic === undefined) {
      if (!defaultIsPublic(fields.kind)) fields.isPublic = false;
    }
    await CommunityLink.update({ communityId, id: linkId, updates: fields }, { tx });
    return requireItem(CommunityLink, target, { tx });
  });
}

async function deleteLink({ actor, communityId, linkId }, context) {
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    await requireItem(CommunityLink, { communityId, id: linkId, label: 'Link' }, { tx });
    await CommunityLink.deleteById({ communityId, id: linkId }, { tx });
  });
}

async function reorderLinks({ actor, communityId, ids }, context) {
  return withWriteLock({ actor, communityId }, context, ({ tx }) =>
    reorderItems({ model: CommunityLink, label: 'link' }, { communityId, ids }, { tx })
  );
}

module.exports = {
  getProfileForEditor,
  updateProfile,
  updateGlocalSettings,
  createTimelineItem,
  updateTimelineItem,
  deleteTimelineItem,
  reorderTimeline,
  createVideo,
  updateVideo,
  deleteVideo,
  reorderVideos,
  createLink,
  updateLink,
  deleteLink,
  reorderLinks
};
