const config = require('../config/env');
const Community = require('../models/Community');
const CommunityProfile = require('../models/CommunityProfile');
const CommunityMember = require('../models/CommunityMember');
const CommunityImage = require('../models/CommunityImage');
const CommunityTimelineItem = require('../models/CommunityTimelineItem');
const CommunityVideo = require('../models/CommunityVideo');
const CommunityLink = require('../models/CommunityLink');
const { withTransaction, withDatabaseRead } = require('../config/database');
const { applicationError } = require('../errors/applicationError');
const { validateLinkValue, defaultIsPublic } = require('../utils/communityLinks');
const imageStorage = require('../adapters/communityImageStorage');
const { getCommunityRole, assertCanEditProfile } = require('./CommunityAccessService');
const { removeImageRow, retireImageFile } = require('./CommunityImageService');

const GALLERY_LIMIT = 60;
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
    await removeImageRow({ communityId, imageId: item.imageId, role: 'timeline' }, { tx });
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
    await removeImageRow(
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

// ---- Images ----

function assertUploadsEnabled() {
  if (!config.communityImages.uploadsEnabled) {
    throw applicationError('EXTERNAL', 'Community image uploads are paused');
  }
}

function galleryFullError() {
  return applicationError('CONFLICT', `A gallery holds at most ${GALLERY_LIMIT} images`);
}

// Admission runs before the upload parser stores anything: the switch, then the community and
// the actor's rights (an admin, or a head; a head of an archived community is refused), then what
// the upload would need to exist. `role` is the kind of image the route stores; `ownerId` is the
// timeline item or video it belongs to. The same checks run again under the write lock.
async function authorizeCommunityImageUpload(
  { actor, communityId, role = 'cover', ownerId },
  context
) {
  assertUploadsEnabled();
  await withDatabaseRead(async (tx) => {
    const community = await Community.findById(communityId, { tx });
    if (!community) throw applicationError('NOT_FOUND', 'Community not found');
    if (!isAdmin(actor) && (await getCommunityRole({ actor, communityId }, { tx })) !== 'head') {
      throw applicationError('FORBIDDEN', 'Not allowed in this community');
    }
    if (!isAdmin(actor) && community.status !== 'active') {
      throw applicationError('CONFLICT', 'Community is archived');
    }
    if (
      role === 'gallery' &&
      (await CommunityImage.countGallery(communityId, { tx })) >= GALLERY_LIMIT
    ) {
      throw galleryFullError();
    }
    if (role === 'timeline') {
      await requireItem(
        CommunityTimelineItem,
        { communityId, id: ownerId, label: 'Timeline item' },
        { tx }
      );
    }
    if (role === 'video_thumbnail') {
      await requireItem(CommunityVideo, { communityId, id: ownerId, label: 'Video' }, { tx });
    }
  }, context);
}

async function discardCommitted(files, context) {
  const results = await Promise.allSettled(
    files.map((file) => imageStorage.discardStoredImage(file.storagePath))
  );
  if (results.some((result) => result.status === 'rejected')) {
    console.error('Unable to discard unreferenced community images', {
      requestId: context?.requestId
    });
  }
}

// The common shape of every community image upload: admission, commit each file to its final
// path, then write the rows under the profile lock (the same locks as every profile write). A
// failed write discards the committed files, unless the commit outcome is unknown: then the rows
// may exist and the files are kept for reconciliation. Staged uploads are always discarded.
async function storeImages({ actor, communityId, role, ownerId, files }, context, write) {
  const committed = [];
  try {
    await authorizeCommunityImageUpload({ actor, communityId, role, ownerId }, context);
    if (files.length === 0) {
      throw applicationError(
        'VALIDATION',
        role === 'gallery' ? 'No files uploaded' : 'No file uploaded'
      );
    }
    for (const file of files) {
      context?.signal?.throwIfAborted();
      committed.push(await imageStorage.commitUpload({ file, communityId, role }));
    }
    return await withWriteLock({ actor, communityId }, context, (locked) =>
      write({ ...locked, committed })
    );
  } catch (error) {
    if (!error.commitOutcomeUnknown) await discardCommitted(committed, context);
    await imageStorage.discardUploads(files).catch(() => {
      console.error('Unable to discard staged community images', { requestId: context?.requestId });
    });
    if (error.code === 'INVALID_IMAGE') throw applicationError('VALIDATION', error.message);
    throw error;
  }
}

function fileColumns(file, actor) {
  return {
    relativePath: file.storagePath,
    mimetype: file.mimetype,
    size: file.size,
    width: file.width,
    height: file.height,
    uploadedBy: actorId(actor)
  };
}

// Stores one file as the image of a fixed place (cover, timeline image or video thumbnail). An
// existing row keeps its id and gets the new file with a higher version; its old file is
// retired in the same transaction. Returns the stored row, read in the transaction, so the
// version in the response is the committed one.
async function putImage({ actor, communityId, role, current, file }, { tx }) {
  let imageId;
  if (current) {
    imageId = current.imageId;
    await CommunityImage.replaceFile({ communityId, imageId, ...fileColumns(file, actor) }, { tx });
    await retireImageFile({ communityId, relativePath: current.relativePath }, { tx });
  } else {
    imageId = await CommunityImage.insert(
      { communityId, role, ...fileColumns(file, actor) },
      { tx }
    );
  }
  return CommunityImage.findById({ communityId, imageId }, { tx });
}

async function uploadCover({ actor, communityId, files }, context) {
  return storeImages({ actor, communityId, role: 'cover', files }, context, async (locked) => {
    const { tx, committed } = locked;
    const [current] = await CommunityImage.findCover([communityId], { tx, lock: 'update' });
    const image = await putImage(
      { actor, communityId, role: 'cover', current, file: committed[0] },
      { tx }
    );
    return { image, file: committed[0] };
  });
}

async function uploadGalleryImages({ actor, communityId, files }, context) {
  return storeImages({ actor, communityId, role: 'gallery', files }, context, async (locked) => {
    const { tx, committed } = locked;
    // Counted and numbered under the profile lock, so concurrent uploads cannot pass 60 or share
    // a position.
    const total = await CommunityImage.countGallery(communityId, { tx });
    if (total + committed.length > GALLERY_LIMIT) throw galleryFullError();
    const first = await CommunityImage.nextGalleryPosition(communityId, { tx });
    const results = [];
    for (const [index, file] of committed.entries()) {
      const imageId = await CommunityImage.insert(
        {
          communityId,
          role: 'gallery',
          displayPosition: first + index,
          ...fileColumns(file, actor)
        },
        { tx }
      );
      results.push({ imageId, file });
    }
    return Promise.all(
      results.map(async ({ imageId, file }) => ({
        image: await CommunityImage.findById({ communityId, imageId }, { tx }),
        file
      }))
    );
  });
}

async function reorderGallery({ actor, communityId, imageIds }, context) {
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    const gallery = await CommunityImage.listGallery(communityId, { tx });
    if (
      !sameIdSet(
        gallery.map((image) => image.imageId),
        imageIds
      )
    ) {
      throw applicationError('CONFLICT', 'The order must list every gallery image exactly once');
    }
    await CommunityImage.reorderGallery({ communityId, imageIds }, { tx });
    return CommunityImage.listGallery(communityId, { tx });
  });
}

// Alt text is the editors' words for the image. Member photos have none, and are not part of the
// editor's image list, so they are not found here.
async function updateImageAlt({ actor, communityId, imageId, updates }, context) {
  const fields = cleanFields(updates, ['altTh', 'altEn']);
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    const image = await CommunityImage.findById({ communityId, imageId }, { tx, lock: 'update' });
    if (!image || image.role === 'person') throw applicationError('NOT_FOUND', 'Image not found');
    await CommunityImage.updateAlt(
      {
        communityId,
        imageId,
        altTh: 'altTh' in fields ? fields.altTh : image.altTh,
        altEn: 'altEn' in fields ? fields.altEn : image.altEn
      },
      { tx }
    );
    return CommunityImage.findById({ communityId, imageId }, { tx });
  });
}

// Gallery images only: a cover is replaced by an upload, and any other image belongs to a
// timeline item, a video or a member, which remove it themselves.
async function deleteGalleryImage({ actor, communityId, imageId }, context) {
  return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
    const image = await CommunityImage.findById({ communityId, imageId }, { tx, lock: 'update' });
    if (!image) throw applicationError('NOT_FOUND', 'Image not found');
    if (image.role === 'cover') {
      throw applicationError('CONFLICT', 'A cover is replaced by uploading a new one, not removed');
    }
    if (image.role !== 'gallery') {
      throw applicationError('CONFLICT', 'This image is in use: remove it through its owner');
    }
    await removeImageRow({ communityId, imageId, role: 'gallery' }, { tx });
    const rest = await CommunityImage.listGallery(communityId, { tx });
    await CommunityImage.reorderGallery(
      { communityId, imageIds: rest.map((remaining) => remaining.imageId) },
      { tx }
    );
  });
}

// The image of a timeline item or a video (`model`, with the column that holds the image id).
// Upload creates it or replaces its file; removal unlinks it first, as the foreign key requires.
function itemImageOperations({ model, label, role, column, attach }) {
  return {
    async upload({ actor, communityId, itemId, files }, context) {
      return storeImages(
        { actor, communityId, role, ownerId: itemId, files },
        context,
        async ({ tx, committed }) => {
          const target = { communityId, id: itemId, label };
          const item = await requireItem(model, target, { tx });
          const existing = item[column]
            ? await CommunityImage.findById(
                { communityId, imageId: item[column] },
                { tx, lock: 'update' }
              )
            : null;
          const current = existing?.role === role ? existing : null;
          const image = await putImage(
            { actor, communityId, role, current, file: committed[0] },
            { tx }
          );
          if (!current) {
            await model.update(
              { communityId, id: itemId, updates: { [column]: image.imageId } },
              { tx }
            );
          }
          return {
            image,
            file: committed[0],
            item: await attach(await requireItem(model, target, { tx }), { tx })
          };
        }
      );
    },
    async remove({ actor, communityId, itemId }, context) {
      return withWriteLock({ actor, communityId }, context, async ({ tx }) => {
        const target = { communityId, id: itemId, label };
        const item = await requireItem(model, target, { tx });
        if (!item[column]) throw applicationError('NOT_FOUND', `${label} has no image`);
        await model.update({ communityId, id: itemId, updates: { [column]: null } }, { tx });
        await removeImageRow({ communityId, imageId: item[column], role }, { tx });
        return attach(await requireItem(model, target, { tx }), { tx });
      });
    }
  };
}

const timelineImage = itemImageOperations({
  model: CommunityTimelineItem,
  label: 'Timeline item',
  role: 'timeline',
  column: 'imageId',
  attach: withTimelineImage
});
const videoThumbnail = itemImageOperations({
  model: CommunityVideo,
  label: 'Video',
  role: 'video_thumbnail',
  column: 'thumbnailImageId',
  attach: withVideoThumbnail
});

const uploadTimelineImage = timelineImage.upload;
const removeTimelineImage = timelineImage.remove;
const uploadVideoThumbnail = ({ videoId, ...input }, context) =>
  videoThumbnail.upload({ ...input, itemId: videoId }, context);
const removeVideoThumbnail = ({ videoId, ...input }, context) =>
  videoThumbnail.remove({ ...input, itemId: videoId }, context);

// Design 6.2: an image is public only while its community is active. A member photo is public
// only while its member is shown and, if linked, active; every other image is served whether or
// not the page is published, so editors can preview drafts with plain image URLs.
async function getPublicImage({ communityId, imageId }, context) {
  return withDatabaseRead(async (tx) => {
    const community = await Community.findById(communityId, { tx });
    if (!community || community.status !== 'active') {
      throw applicationError('NOT_FOUND', 'Image not found');
    }
    const image = await CommunityImage.findById({ communityId, imageId }, { tx });
    if (!image) throw applicationError('NOT_FOUND', 'Image not found');
    if (
      image.role === 'person' &&
      !(await CommunityMember.findPublicPhoto({ communityId, imageId }, { tx }))
    ) {
      throw applicationError('NOT_FOUND', 'Image not found');
    }
    return {
      filePath: imageStorage.resolveStoragePath(image.relativePath),
      mimetype: image.mimetype,
      version: image.version
    };
  }, context);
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
  reorderLinks,
  authorizeCommunityImageUpload,
  uploadCover,
  uploadGalleryImages,
  reorderGallery,
  updateImageAlt,
  deleteGalleryImage,
  uploadTimelineImage,
  removeTimelineImage,
  uploadVideoThumbnail,
  removeVideoThumbnail,
  getPublicImage
};
