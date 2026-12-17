const config = require('../config/env');
const CommunityProfile = require('../models/CommunityProfile');
const CommunityImage = require('../models/CommunityImage');
const CommunityMember = require('../models/CommunityMember');
const CommunityTimelineItem = require('../models/CommunityTimelineItem');
const CommunityVideo = require('../models/CommunityVideo');
const CommunityLink = require('../models/CommunityLink');
const { withDatabaseRead } = require('../config/database');
const { applicationError } = require('../errors/applicationError');

const DEFAULT_PAGE_SIZE = config.pagination.defaultPageSize;
const MAX_PAGE_SIZE = config.pagination.maxPageSize;

async function listCommunities({ filters }, context) {
  const { limit, offset } = filters;
  return withDatabaseRead(async (tx) => {
    const rows = await CommunityProfile.findPublished(
      {
        limit: Math.min(limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
        offset: offset ?? 0
      },
      { tx }
    );
    // One query for the whole page; a community without a cover has no entry.
    const covers = await CommunityImage.findCover(
      rows.map((row) => row.community.communityId),
      { tx }
    );
    return rows.map((row) => ({
      ...row,
      cover: covers.find((cover) => cover.communityId === row.community.communityId) ?? null
    }));
  }, context);
}

const byPosition = (left, right) =>
  (left.displayPosition ?? 0) - (right.displayPosition ?? 0) || left.imageId - right.imageId;

// Draft, archived and unknown slugs look the same from outside: the model returns only
// published pages of active communities. Everything else is read once per table, inside one
// read transaction, so the page is a single consistent snapshot. Shown members come from the
// one visibility rule (`listPublicMembers`); the images they, the timeline and the videos point
// at come from the community's single image query, so a hidden member's photo never joins in.
async function getCommunity({ slug }, context) {
  return withDatabaseRead(async (tx) => {
    const row = await CommunityProfile.findPublishedBySlug(slug, { tx });
    if (!row) throw applicationError('NOT_FOUND', 'Community not found');
    const communityId = row.community.communityId;
    const images = await CommunityImage.listForCommunity(communityId, { tx });
    const people = await CommunityMember.listPublicMembers({ communityIds: [communityId] }, { tx });
    const timeline = await CommunityTimelineItem.list(communityId, { tx });
    const videos = await CommunityVideo.list(communityId, { tx });
    const links = await CommunityLink.list(communityId, { tx, publicOnly: true });

    const imageById = new Map(images.map((image) => [image.imageId, image]));
    const imageOf = (imageId) => (imageId ? (imageById.get(imageId) ?? null) : null);
    const shown = people.map((person) => ({ ...person, photo: imageOf(person.photoImageId) }));
    return {
      ...row,
      cover: images.find((image) => image.role === 'cover') ?? null,
      gallery: images.filter((image) => image.role === 'gallery').sort(byPosition),
      leaders: shown.filter((person) => person.isLeader),
      members: shown.filter((person) => !person.isLeader),
      timeline: timeline.map((item) => ({ ...item, image: imageOf(item.imageId) })),
      videos: videos.map((video) => ({ ...video, thumbnail: imageOf(video.thumbnailImageId) })),
      links
    };
  }, context);
}

module.exports = { listCommunities, getCommunity };
