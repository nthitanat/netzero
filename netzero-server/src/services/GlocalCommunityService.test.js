jest.mock('../models/CommunityProfile', () => ({
  findPublished: jest.fn(),
  findPublishedBySlug: jest.fn()
}));
jest.mock('../models/CommunityImage', () => ({
  findCover: jest.fn(),
  listForCommunity: jest.fn()
}));
jest.mock('../models/CommunityMember', () => ({ listPublicMembers: jest.fn() }));
jest.mock('../models/CommunityTimelineItem', () => ({ list: jest.fn() }));
jest.mock('../models/CommunityVideo', () => ({ list: jest.fn() }));
jest.mock('../models/CommunityLink', () => ({ list: jest.fn() }));
jest.mock('../config/database', () => ({ withDatabaseRead: jest.fn() }));

const CommunityProfile = require('../models/CommunityProfile');
const CommunityImage = require('../models/CommunityImage');
const CommunityMember = require('../models/CommunityMember');
const CommunityTimelineItem = require('../models/CommunityTimelineItem');
const CommunityVideo = require('../models/CommunityVideo');
const CommunityLink = require('../models/CommunityLink');
const { withDatabaseRead } = require('../config/database');
const Service = require('./GlocalCommunityService');

const tx = { execute: jest.fn() };
const published = (communityId) => ({
  community: { communityId, slug: `c-${communityId}` },
  profile: { communityId }
});
const image = (imageId, role, extra = {}) => ({ imageId, communityId: 7, role, ...extra });
const person = (memberId, isLeader, photoImageId = null, displayOrder = 0) => ({
  memberId,
  isLeader,
  photoImageId,
  displayOrder
});

beforeEach(() => {
  jest.clearAllMocks();
  withDatabaseRead.mockImplementation((operation) => operation(tx));
  CommunityImage.findCover.mockResolvedValue([]);
  CommunityImage.listForCommunity.mockResolvedValue([]);
  CommunityMember.listPublicMembers.mockResolvedValue([]);
  CommunityTimelineItem.list.mockResolvedValue([]);
  CommunityVideo.list.mockResolvedValue([]);
  CommunityLink.list.mockResolvedValue([]);
});

test('list reads one page and fetches every cover in one batch', async () => {
  CommunityProfile.findPublished.mockResolvedValue([published(3), published(5)]);
  CommunityImage.findCover.mockResolvedValue([image(40, 'cover', { communityId: 5 })]);
  const rows = await Service.listCommunities({ filters: { limit: 500 } });
  expect(CommunityProfile.findPublished).toHaveBeenCalledWith({ limit: 100, offset: 0 }, { tx });
  expect(CommunityImage.findCover).toHaveBeenCalledTimes(1);
  expect(CommunityImage.findCover).toHaveBeenCalledWith([3, 5], { tx });
  expect(rows.map((row) => row.cover?.imageId ?? null)).toEqual([null, 40]);
});

test('list of an empty page still reads once and returns nothing', async () => {
  CommunityProfile.findPublished.mockResolvedValue([]);
  expect(await Service.listCommunities({ filters: { limit: 5, offset: 10 } })).toEqual([]);
  expect(CommunityProfile.findPublished).toHaveBeenCalledWith({ limit: 5, offset: 10 }, { tx });
});

test('detail is 404 for an unpublished, archived or unknown slug', async () => {
  CommunityProfile.findPublishedBySlug.mockResolvedValue(null);
  await expect(Service.getCommunity({ slug: 'nope' })).rejects.toMatchObject({
    code: 'NOT_FOUND'
  });
  expect(CommunityMember.listPublicMembers).not.toHaveBeenCalled();
});

test('detail runs one query per table and splits leaders from members without repeats', async () => {
  CommunityProfile.findPublishedBySlug.mockResolvedValue(published(7));
  CommunityImage.listForCommunity.mockResolvedValue([
    image(1, 'cover'),
    image(2, 'gallery', { displayPosition: 2 }),
    image(3, 'gallery', { displayPosition: 1 }),
    image(4, 'person'),
    image(5, 'timeline'),
    image(6, 'video_thumbnail')
  ]);
  CommunityMember.listPublicMembers.mockResolvedValue([
    person(11, true, 4, 1),
    person(12, false, null, 2),
    person(13, true, null, 3)
  ]);
  CommunityTimelineItem.list.mockResolvedValue([
    { id: 1, imageId: 5 },
    { id: 2, imageId: null }
  ]);
  CommunityVideo.list.mockResolvedValue([{ id: 1, thumbnailImageId: 6 }]);
  CommunityLink.list.mockResolvedValue([{ id: 1 }]);

  const detail = await Service.getCommunity({ slug: 'c-7' });

  for (const mocked of [
    CommunityImage.listForCommunity,
    CommunityMember.listPublicMembers,
    CommunityTimelineItem.list,
    CommunityVideo.list,
    CommunityLink.list
  ]) {
    expect(mocked).toHaveBeenCalledTimes(1);
  }
  expect(CommunityMember.listPublicMembers).toHaveBeenCalledWith({ communityIds: [7] }, { tx });
  expect(CommunityLink.list).toHaveBeenCalledWith(7, { tx, publicOnly: true });
  expect(detail.cover.imageId).toBe(1);
  expect(detail.gallery.map((entry) => entry.imageId)).toEqual([3, 2]);
  expect(detail.leaders.map((entry) => entry.memberId)).toEqual([11, 13]);
  expect(detail.members.map((entry) => entry.memberId)).toEqual([12]);
  expect(detail.leaders[0].photo.imageId).toBe(4);
  expect(detail.leaders[1].photo).toBeNull();
  expect(detail.timeline.map((entry) => entry.image?.imageId ?? null)).toEqual([5, null]);
  expect(detail.videos[0].thumbnail.imageId).toBe(6);
  expect(detail.links).toEqual([{ id: 1 }]);
});
