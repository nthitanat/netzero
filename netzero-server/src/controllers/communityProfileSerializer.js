const { imageUrl } = require('./imageSerializer');

function pair(th, en) {
  return { th: th ?? null, en: en ?? null };
}

function serializeAlt(image) {
  return image.altTh == null && image.altEn == null ? null : pair(image.altTh, image.altEn);
}

function imageFields(image) {
  return {
    id: image.imageId,
    url: imageUrl({
      path: `/communities/${image.communityId}/images/${image.imageId}`,
      version: image.version
    }),
    width: image.width ?? null,
    height: image.height ?? null,
    alt: serializeAlt(image),
    version: image.version
  };
}

// The image object of a timeline item or a video thumbnail, or null without one.
function serializeImage(image) {
  return image ? imageFields(image) : null;
}

function serializeImageRow(image) {
  const { id, url, width, height, alt, version } = imageFields(image);
  return {
    id,
    role: image.role,
    displayPosition: image.displayPosition ?? null,
    url,
    width,
    height,
    alt,
    version
  };
}

// An upload's answer for one stored image: the image object, and what was written to disk.
function serializeUploadedImage(image, file) {
  const { id, url, version } = imageFields(image);
  return {
    id,
    filename: file.filename,
    url,
    version,
    size: file.size,
    mimetype: file.mimetype,
    image: serializeImageRow(image)
  };
}

function serializeTimelineItem(item) {
  return {
    id: item.id,
    periodLabel: item.periodLabel,
    title: pair(item.titleTh, item.titleEn),
    description: pair(item.descriptionTh, item.descriptionEn),
    image: serializeImage(item.image),
    displayPosition: item.displayPosition
  };
}

function serializeVideo(video) {
  return {
    id: video.id,
    provider: video.provider,
    key: video.videoKey,
    title: pair(video.titleTh, video.titleEn),
    thumbnail: serializeImage(video.thumbnail),
    displayPosition: video.displayPosition
  };
}

function serializeLink(link) {
  return {
    id: link.id,
    kind: link.kind,
    value: link.value,
    label: pair(link.labelTh, link.labelEn),
    isPublic: link.isPublic,
    displayPosition: link.displayPosition
  };
}

function serializeProfile(profile) {
  return {
    tagline: pair(profile.taglineTh, profile.taglineEn),
    story: pair(profile.storyTh, profile.storyEn),
    storyDetails: pair(profile.storyDetailsTh, profile.storyDetailsEn),
    schedule: pair(profile.scheduleTh, profile.scheduleEn),
    establishedYear: profile.establishedYear ?? null,
    registrationOpen: Boolean(profile.registrationOpen),
    glocalStatus: profile.glocalStatus,
    isFeatured: Boolean(profile.isFeatured),
    glocalOrder: profile.glocalOrder,
    version: profile.version,
    publishedAt: profile.publishedAt ?? null
  };
}

// The editor contract: what a head or admin sees, drafts and non-public links included.
function serializeEditorPayload({ community, profile, images, timeline, videos, links }) {
  return {
    community: {
      id: community.communityId,
      slug: community.slug,
      name: pair(community.nameTh, community.nameEn),
      status: community.status
    },
    profile: serializeProfile(profile),
    images: images.map(serializeImageRow),
    timeline: timeline.map(serializeTimelineItem),
    videos: videos.map(serializeVideo),
    links: links.map(serializeLink)
  };
}

module.exports = {
  serializeEditorPayload,
  serializeTimelineItem,
  serializeVideo,
  serializeLink,
  serializeImageRow,
  serializeUploadedImage
};
