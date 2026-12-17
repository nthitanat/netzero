jest.mock('../models/Community', () => ({ findById: jest.fn(), lockForShare: jest.fn() }));
jest.mock('../models/CommunityMember', () => ({ findRole: jest.fn() }));
jest.mock('../models/CommunityProfile', () => ({
  findByCommunityId: jest.fn(),
  insertDefault: jest.fn(),
  update: jest.fn(),
  setGlocal: jest.fn()
}));
jest.mock('../models/CommunityImage', () => ({
  listForCommunity: jest.fn(),
  findById: jest.fn(),
  findCover: jest.fn(),
  deleteById: jest.fn()
}));
const mockItemModel = () => ({
  list: jest.fn(),
  findById: jest.fn(),
  insert: jest.fn(),
  update: jest.fn(),
  deleteById: jest.fn(),
  reorder: jest.fn()
});
jest.mock('../models/CommunityTimelineItem', () => mockItemModel());
jest.mock('../models/CommunityVideo', () => mockItemModel());
jest.mock('../models/CommunityLink', () => mockItemModel());
jest.mock('../config/database', () => ({
  withTransaction: jest.fn(),
  withDatabaseRead: jest.fn()
}));
jest.mock('./ImageRetirementService', () => ({ recordImageRetirement: jest.fn() }));

const config = require('../config/env');
const Community = require('../models/Community');
const CommunityMember = require('../models/CommunityMember');
const CommunityProfile = require('../models/CommunityProfile');
const CommunityImage = require('../models/CommunityImage');
const CommunityTimelineItem = require('../models/CommunityTimelineItem');
const CommunityVideo = require('../models/CommunityVideo');
const CommunityLink = require('../models/CommunityLink');
const { withTransaction, withDatabaseRead } = require('../config/database');
const { recordImageRetirement } = require('./ImageRetirementService');
const Service = require('./CommunityProfileService');

const tx = { execute: jest.fn() };
const admin = { userId: 3, role: 'admin' };
const head = { userId: 4, role: 'seller' };
const member = { userId: 6, role: 'user' };
const community = {
  communityId: 1,
  slug: 'alpha',
  nameTh: 'อัลฟา',
  nameEn: 'Alpha',
  status: 'active'
};
const archived = { ...community, status: 'archived' };
const emptyProfile = {
  communityId: 1,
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
  glocalOrder: 0,
  version: 1,
  updatedBy: null
};
const editedProfile = { ...emptyProfile, taglineTh: 'สโลแกน', version: 3, updatedBy: 4 };
const coverRow = { imageId: 9, communityId: 1, role: 'cover', version: 1 };

function actAs(actor, role = null, status = 'active') {
  const row = { ...community, status };
  Community.lockForShare.mockResolvedValue(row);
  Community.findById.mockResolvedValue(row);
  CommunityMember.findRole.mockResolvedValue(actor.role === 'admin' ? null : role);
}

beforeEach(() => {
  jest.resetAllMocks();
  config.communityImages.retirementEnabled = true;
  withTransaction.mockImplementation((operation) => operation(tx));
  withDatabaseRead.mockImplementation((operation) => operation(tx));
  actAs(head, 'head');
  CommunityProfile.findByCommunityId.mockResolvedValue(emptyProfile);
  CommunityProfile.update.mockResolvedValue(true);
  CommunityProfile.setGlocal.mockResolvedValue(true);
  CommunityImage.listForCommunity.mockResolvedValue([]);
  CommunityImage.findCover.mockResolvedValue([]);
  for (const model of [CommunityTimelineItem, CommunityVideo, CommunityLink]) {
    model.list.mockResolvedValue([]);
    model.update.mockResolvedValue(true);
    model.deleteById.mockResolvedValue(true);
  }
});

describe('getProfileForEditor', () => {
  test('returns defaults at version 0 when no profile row exists yet', async () => {
    CommunityProfile.findByCommunityId.mockResolvedValue(null);
    const payload = await Service.getProfileForEditor({ actor: head, communityId: 1 });
    expect(payload.community).toEqual(community);
    expect(payload.profile).toMatchObject({
      taglineTh: null,
      registrationOpen: false,
      glocalStatus: 'draft',
      isFeatured: false,
      glocalOrder: 0,
      version: 0
    });
    expect(CommunityProfile.insertDefault).not.toHaveBeenCalled();
    expect(payload).toMatchObject({ images: [], timeline: [], videos: [], links: [] });
  });

  test('a never-edited row reports version 0, an edited one its version', async () => {
    expect(
      (await Service.getProfileForEditor({ actor: head, communityId: 1 })).profile.version
    ).toBe(0);
    CommunityProfile.findByCommunityId.mockResolvedValue(editedProfile);
    expect(
      (await Service.getProfileForEditor({ actor: head, communityId: 1 })).profile.version
    ).toBe(3);
  });

  test('lists every image but person photos, attaches images and keeps private links', async () => {
    CommunityImage.listForCommunity.mockResolvedValue([
      coverRow,
      { imageId: 10, communityId: 1, role: 'person' },
      { imageId: 11, communityId: 1, role: 'timeline' },
      { imageId: 12, communityId: 1, role: 'video_thumbnail' }
    ]);
    CommunityTimelineItem.list.mockResolvedValue([
      { id: 5, imageId: 11 },
      { id: 6, imageId: null }
    ]);
    CommunityVideo.list.mockResolvedValue([{ id: 7, thumbnailImageId: 12 }]);
    CommunityLink.list.mockResolvedValue([{ id: 8, kind: 'phone', isPublic: false }]);
    const payload = await Service.getProfileForEditor({ actor: admin, communityId: 1 });
    expect(payload.images.map((image) => image.imageId)).toEqual([9, 11, 12]);
    expect(payload.timeline.map((item) => item.image?.imageId ?? null)).toEqual([11, null]);
    expect(payload.videos[0].thumbnail.imageId).toBe(12);
    expect(payload.links).toEqual([{ id: 8, kind: 'phone', isPublic: false }]);
    expect(CommunityLink.list).toHaveBeenCalledWith(1, { tx });
  });

  test('a head of an archived community may read it; members and strangers may not', async () => {
    actAs(head, 'head', 'archived');
    await expect(
      Service.getProfileForEditor({ actor: head, communityId: 1 })
    ).resolves.toBeDefined();
    actAs(member, 'member');
    await expect(
      Service.getProfileForEditor({ actor: member, communityId: 1 })
    ).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    CommunityMember.findRole.mockResolvedValue(null);
    await expect(
      Service.getProfileForEditor({ actor: member, communityId: 1 })
    ).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    Community.findById.mockResolvedValue(null);
    await expect(
      Service.getProfileForEditor({ actor: admin, communityId: 9 })
    ).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
  });
});

describe('updateProfile', () => {
  test('rejects a stale profile version', async () => {
    CommunityProfile.findByCommunityId.mockResolvedValue(editedProfile);
    await expect(
      Service.updateProfile({
        actor: head,
        communityId: 1,
        version: 2,
        updates: { taglineTh: 'x' }
      })
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'This page was changed by someone else' });
    expect(CommunityProfile.update).not.toHaveBeenCalled();
  });

  test('a version 0 save is stale once the page has been edited', async () => {
    CommunityProfile.findByCommunityId.mockResolvedValue(editedProfile);
    await expect(
      Service.updateProfile({
        actor: head,
        communityId: 1,
        version: 0,
        updates: { taglineTh: 'x' }
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  test('the first save creates the row, locks it and writes at version 0', async () => {
    await Service.updateProfile({
      actor: head,
      communityId: 1,
      version: 0,
      updates: {
        taglineTh: '  สวัสดี ',
        taglineEn: '   ',
        registrationOpen: true,
        establishedYear: 1999
      }
    });
    expect(CommunityProfile.insertDefault).toHaveBeenCalledWith(1, { tx });
    expect(CommunityProfile.findByCommunityId).toHaveBeenCalledWith(1, { tx, lock: 'update' });
    expect(CommunityProfile.update).toHaveBeenCalledWith(
      {
        communityId: 1,
        expectedVersion: 1,
        updates: {
          taglineTh: 'สวัสดี',
          taglineEn: null,
          registrationOpen: true,
          establishedYear: 1999
        },
        updatedBy: 4
      },
      { tx }
    );
    expect(Community.lockForShare).toHaveBeenCalledWith(1, { tx });
  });

  test('saves with the stored version and answers with the fresh payload', async () => {
    CommunityProfile.findByCommunityId
      .mockResolvedValueOnce(editedProfile)
      .mockResolvedValueOnce({ ...editedProfile, version: 4, taglineTh: 'ใหม่' });
    const payload = await Service.updateProfile({
      actor: admin,
      communityId: 1,
      version: 3,
      updates: { taglineTh: 'ใหม่' }
    });
    expect(CommunityProfile.update.mock.calls[0][0].expectedVersion).toBe(3);
    expect(payload.profile).toMatchObject({ taglineTh: 'ใหม่', version: 4 });
  });

  test('a lost race on the update is a conflict', async () => {
    CommunityProfile.update.mockResolvedValue(false);
    await expect(
      Service.updateProfile({
        actor: head,
        communityId: 1,
        version: 0,
        updates: { taglineTh: 'x' }
      })
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'This page was changed by someone else' });
  });

  test('members and strangers are refused, heads of an archived community get 409, admins may edit', async () => {
    const input = { communityId: 1, version: 0, updates: { taglineTh: 'x' } };
    actAs(member, 'member');
    await expect(Service.updateProfile({ ...input, actor: member })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    CommunityMember.findRole.mockResolvedValue(null);
    await expect(Service.updateProfile({ ...input, actor: member })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    actAs(head, 'head', 'archived');
    await expect(Service.updateProfile({ ...input, actor: head })).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    expect(CommunityProfile.insertDefault).not.toHaveBeenCalled();
    actAs(admin, null, 'archived');
    await expect(Service.updateProfile({ ...input, actor: admin })).resolves.toBeDefined();
  });
});

describe('updateGlocalSettings', () => {
  test('only admins change Glocal settings', async () => {
    for (const actor of [head, member]) {
      await expect(
        Service.updateGlocalSettings({ actor, communityId: 1, isFeatured: true })
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    expect(withTransaction).not.toHaveBeenCalled();
    expect(CommunityProfile.setGlocal).not.toHaveBeenCalled();
  });

  test('publishing needs tagline, story and cover', async () => {
    const message = 'A published page needs a tagline, a story and a cover';
    const publish = () =>
      Service.updateGlocalSettings({ actor: admin, communityId: 1, glocalStatus: 'published' });
    actAs(admin);
    CommunityProfile.findByCommunityId.mockResolvedValue({ ...emptyProfile, storyTh: 'เรื่อง' });
    CommunityImage.findCover.mockResolvedValue([coverRow]);
    await expect(publish()).rejects.toMatchObject({ code: 'CONFLICT', message });
    CommunityProfile.findByCommunityId.mockResolvedValue({ ...emptyProfile, taglineEn: 'Tag' });
    await expect(publish()).rejects.toMatchObject({ code: 'CONFLICT', message });
    CommunityProfile.findByCommunityId.mockResolvedValue({
      ...emptyProfile,
      taglineEn: 'Tag',
      storyTh: '  '
    });
    await expect(publish()).rejects.toMatchObject({ code: 'CONFLICT', message });
    CommunityProfile.findByCommunityId.mockResolvedValue({
      ...emptyProfile,
      taglineEn: 'Tag',
      storyEn: 'Story'
    });
    CommunityImage.findCover.mockResolvedValue([]);
    await expect(publish()).rejects.toMatchObject({ code: 'CONFLICT', message });
    expect(CommunityProfile.setGlocal).not.toHaveBeenCalled();
    CommunityImage.findCover.mockResolvedValue([coverRow]);
    await expect(publish()).resolves.toBeDefined();
    expect(CommunityProfile.setGlocal).toHaveBeenCalledWith(
      {
        communityId: 1,
        glocalStatus: 'published',
        isFeatured: undefined,
        glocalOrder: undefined,
        actorId: 3
      },
      { tx }
    );
    expect(CommunityImage.findCover).toHaveBeenCalledWith([1], { tx, lock: 'share' });
  });

  test('featured, order and unpublishing need no content', async () => {
    actAs(admin);
    await Service.updateGlocalSettings({
      actor: admin,
      communityId: 1,
      isFeatured: true,
      glocalOrder: 4
    });
    await Service.updateGlocalSettings({ actor: admin, communityId: 1, glocalStatus: 'draft' });
    expect(CommunityProfile.setGlocal).toHaveBeenCalledTimes(2);
    expect(CommunityImage.findCover).not.toHaveBeenCalled();
    expect(CommunityProfile.insertDefault).toHaveBeenCalledWith(1, { tx });
  });

  test('an unknown community is NOT_FOUND', async () => {
    Community.lockForShare.mockResolvedValue(null);
    await expect(
      Service.updateGlocalSettings({ actor: admin, communityId: 9, isFeatured: true })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('timeline', () => {
  test('creates an item with trimmed text and answers with it', async () => {
    CommunityTimelineItem.insert.mockResolvedValue(5);
    CommunityTimelineItem.findById.mockResolvedValue({ id: 5, imageId: null });
    const item = await Service.createTimelineItem({
      actor: head,
      communityId: 1,
      data: { periodLabel: ' 2024 ', titleTh: ' เริ่ม ', titleEn: '  ', descriptionTh: 'รายละเอียด' }
    });
    expect(CommunityProfile.insertDefault).toHaveBeenCalledWith(1, { tx });
    expect(CommunityTimelineItem.insert).toHaveBeenCalledWith(
      {
        communityId: 1,
        periodLabel: '2024',
        titleTh: 'เริ่ม',
        titleEn: null,
        descriptionTh: 'รายละเอียด',
        descriptionEn: undefined
      },
      { tx }
    );
    expect(item).toEqual({ id: 5, imageId: null, image: null });
  });

  test('a blank Thai title or period is a 400', async () => {
    await expect(
      Service.createTimelineItem({
        actor: head,
        communityId: 1,
        data: { periodLabel: '2024', titleTh: ' ' }
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    CommunityTimelineItem.findById.mockResolvedValue({ id: 5 });
    await expect(
      Service.updateTimelineItem({
        actor: head,
        communityId: 1,
        itemId: 5,
        updates: { titleTh: ' ' }
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(
      Service.updateTimelineItem({
        actor: head,
        communityId: 1,
        itemId: 5,
        updates: { periodLabel: '' }
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  test('updating an unknown item is NOT_FOUND', async () => {
    CommunityTimelineItem.findById.mockResolvedValue(null);
    await expect(
      Service.updateTimelineItem({
        actor: head,
        communityId: 1,
        itemId: 5,
        updates: { titleEn: 'x' }
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      Service.deleteTimelineItem({ actor: head, communityId: 1, itemId: 5 })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('updates the given fields and answers with the stored item and its image', async () => {
    CommunityTimelineItem.findById
      .mockResolvedValueOnce({ id: 5, imageId: 11 })
      .mockResolvedValueOnce({ id: 5, imageId: 11, titleEn: 'x' });
    CommunityImage.findById.mockResolvedValue({ imageId: 11, role: 'timeline' });
    const item = await Service.updateTimelineItem({
      actor: head,
      communityId: 1,
      itemId: 5,
      updates: { titleEn: ' x ' }
    });
    expect(CommunityTimelineItem.update).toHaveBeenCalledWith(
      { communityId: 1, id: 5, updates: { titleEn: 'x' } },
      { tx }
    );
    expect(item.image).toEqual({ imageId: 11, role: 'timeline' });
  });

  test('deleting retires the item image row and its file', async () => {
    CommunityTimelineItem.findById.mockResolvedValue({ id: 5, imageId: 11 });
    CommunityImage.findById.mockResolvedValue({
      imageId: 11,
      role: 'timeline',
      relativePath: 'communities/1/timeline/timeline_a.jpg'
    });
    await Service.deleteTimelineItem({ actor: head, communityId: 1, itemId: 5 });
    expect(CommunityTimelineItem.deleteById).toHaveBeenCalledWith(
      { communityId: 1, id: 5 },
      { tx }
    );
    expect(CommunityImage.findById).toHaveBeenCalledWith(
      { communityId: 1, imageId: 11 },
      { tx, lock: 'update' }
    );
    expect(CommunityImage.deleteById).toHaveBeenCalledWith({ communityId: 1, imageId: 11 }, { tx });
    expect(recordImageRetirement).toHaveBeenCalledWith(
      {
        resource: 'community',
        resourceId: 1,
        relativePath: 'communities/1/timeline/timeline_a.jpg'
      },
      { tx }
    );
  });

  test('deleting without an image, or with retirement off, queues nothing', async () => {
    CommunityTimelineItem.findById.mockResolvedValue({ id: 5, imageId: null });
    await Service.deleteTimelineItem({ actor: head, communityId: 1, itemId: 5 });
    expect(CommunityImage.deleteById).not.toHaveBeenCalled();
    config.communityImages.retirementEnabled = false;
    CommunityTimelineItem.findById.mockResolvedValue({ id: 5, imageId: 11 });
    CommunityImage.findById.mockResolvedValue({ imageId: 11, role: 'timeline', relativePath: 'x' });
    await Service.deleteTimelineItem({ actor: head, communityId: 1, itemId: 5 });
    expect(CommunityImage.deleteById).toHaveBeenCalled();
    expect(recordImageRetirement).not.toHaveBeenCalled();
  });

  test('reorder must list every item exactly once', async () => {
    CommunityTimelineItem.list.mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]);
    for (const ids of [[1, 2], [1, 2, 3, 4], [1, 2, 2], [1, 2, 9], []]) {
      await expect(
        Service.reorderTimeline({ actor: head, communityId: 1, ids })
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    }
    expect(CommunityTimelineItem.reorder).not.toHaveBeenCalled();
    await Service.reorderTimeline({ actor: head, communityId: 1, ids: [3, 1, 2] });
    expect(CommunityTimelineItem.reorder).toHaveBeenCalledWith(
      { communityId: 1, ids: [3, 1, 2] },
      { tx }
    );
  });

  test('an empty list is a valid order of no items', async () => {
    await expect(
      Service.reorderTimeline({ actor: head, communityId: 1, ids: [] })
    ).resolves.toEqual([]);
  });

  test('heads of an archived community get 409 on every write', async () => {
    actAs(head, 'head', 'archived');
    const base = { actor: head, communityId: 1 };
    for (const call of [
      () => Service.createTimelineItem({ ...base, data: { periodLabel: '1', titleTh: 'ก' } }),
      () => Service.updateTimelineItem({ ...base, itemId: 1, updates: { titleEn: 'x' } }),
      () => Service.deleteTimelineItem({ ...base, itemId: 1 }),
      () => Service.reorderTimeline({ ...base, ids: [] }),
      () => Service.createVideo({ ...base, data: { videoKey: 'dQw4w9WgXcQ', titleTh: 'ก' } }),
      () => Service.deleteVideo({ ...base, videoId: 1 }),
      () => Service.reorderVideos({ ...base, ids: [] }),
      () =>
        Service.createLink({ ...base, data: { kind: 'website', value: 'https://example.com' } }),
      () => Service.deleteLink({ ...base, linkId: 1 }),
      () => Service.reorderLinks({ ...base, ids: [] })
    ]) {
      await expect(call()).rejects.toMatchObject({
        code: 'CONFLICT',
        message: 'Community is archived'
      });
    }
  });
});

describe('videos', () => {
  const data = { videoKey: 'dQw4w9WgXcQ', titleTh: ' วิดีโอ ', titleEn: undefined };

  test('creates a video with the normalized key', async () => {
    CommunityVideo.insert.mockResolvedValue(7);
    CommunityVideo.findById.mockResolvedValue({ id: 7, thumbnailImageId: null });
    const video = await Service.createVideo({ actor: head, communityId: 1, data });
    expect(CommunityVideo.insert).toHaveBeenCalledWith(
      { communityId: 1, videoKey: 'dQw4w9WgXcQ', titleTh: 'วิดีโอ', titleEn: undefined },
      { tx }
    );
    expect(video).toEqual({ id: 7, thumbnailImageId: null, thumbnail: null });
  });

  test('the same video twice is a conflict', async () => {
    CommunityVideo.insert.mockRejectedValue(
      Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' })
    );
    await expect(Service.createVideo({ actor: head, communityId: 1, data })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'This video is already on the page'
    });
    CommunityVideo.findById.mockResolvedValue({ id: 7 });
    CommunityVideo.update.mockRejectedValue(
      Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' })
    );
    await expect(
      Service.updateVideo({
        actor: head,
        communityId: 1,
        videoId: 7,
        updates: { videoKey: 'abcdefghijk' }
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  test('delete retires the thumbnail; reorder checks the id set', async () => {
    CommunityVideo.findById.mockResolvedValue({ id: 7, thumbnailImageId: 12 });
    CommunityImage.findById.mockResolvedValue({
      imageId: 12,
      role: 'video_thumbnail',
      relativePath: 'communities/1/video_thumbnail/v.jpg'
    });
    await Service.deleteVideo({ actor: head, communityId: 1, videoId: 7 });
    expect(CommunityVideo.deleteById).toHaveBeenCalledWith({ communityId: 1, id: 7 }, { tx });
    expect(recordImageRetirement).toHaveBeenCalled();
    CommunityVideo.list.mockResolvedValue([{ id: 7 }, { id: 8 }]);
    await expect(
      Service.reorderVideos({ actor: head, communityId: 1, ids: [7] })
    ).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    await Service.reorderVideos({ actor: head, communityId: 1, ids: [8, 7] });
    expect(CommunityVideo.reorder).toHaveBeenCalledWith({ communityId: 1, ids: [8, 7] }, { tx });
  });
});

describe('links', () => {
  test('links: web kinds require https, phone and email default private', async () => {
    CommunityLink.insert.mockResolvedValue(1);
    CommunityLink.findById.mockResolvedValue({ id: 1 });
    await expect(
      Service.createLink({
        actor: head,
        communityId: 1,
        data: { kind: 'website', value: 'http://example.com' }
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(CommunityLink.insert).not.toHaveBeenCalled();
    await Service.createLink({
      actor: head,
      communityId: 1,
      data: { kind: 'phone', value: '081 234 5678' }
    });
    await Service.createLink({
      actor: head,
      communityId: 1,
      data: { kind: 'email', value: 'a@example.com' }
    });
    await Service.createLink({
      actor: head,
      communityId: 1,
      data: { kind: 'phone', value: '081 234 5678', isPublic: true, labelTh: ' โทร ' }
    });
    await Service.createLink({
      actor: head,
      communityId: 1,
      data: { kind: 'website', value: ' https://example.com ' }
    });
    const stored = CommunityLink.insert.mock.calls.map(([input]) => input);
    expect(stored.map((input) => input.isPublic)).toEqual([false, false, true, true]);
    expect(stored[2].labelTh).toBe('โทร');
    expect(stored[3].value).toBe('https://example.com');
  });

  test('an update is checked against the stored kind and value', async () => {
    CommunityLink.findById.mockResolvedValue({
      id: 1,
      kind: 'website',
      value: 'https://example.com',
      isPublic: true
    });
    const update = (updates) =>
      Service.updateLink({ actor: head, communityId: 1, linkId: 1, updates });
    await expect(update({ value: 'ftp://example.com' })).rejects.toMatchObject({
      code: 'VALIDATION'
    });
    await expect(update({ kind: 'phone' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(update({ kind: 'phone', value: '081 234 5678' })).resolves.toBeDefined();
    await expect(update({ isPublic: false })).resolves.toBeDefined();
    expect(CommunityLink.update).toHaveBeenCalledTimes(2);
    expect(CommunityLink.update.mock.calls[0][0].updates).toEqual({
      kind: 'phone',
      value: '081 234 5678',
      isPublic: false
    });
  });

  test('delete and reorder', async () => {
    CommunityLink.findById.mockResolvedValue(null);
    await expect(
      Service.deleteLink({ actor: head, communityId: 1, linkId: 1 })
    ).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    CommunityLink.list.mockResolvedValue([{ id: 1 }, { id: 2 }]);
    await expect(
      Service.reorderLinks({ actor: head, communityId: 1, ids: [2] })
    ).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    await Service.reorderLinks({ actor: head, communityId: 1, ids: [2, 1] });
    expect(CommunityLink.reorder).toHaveBeenCalledWith({ communityId: 1, ids: [2, 1] }, { tx });
  });
});

describe('fix round 1', () => {
  const published = {
    ...emptyProfile,
    taglineTh: 'สโลแกน',
    storyEn: 'Story',
    glocalStatus: 'published',
    version: 4
  };
  const save = (updates) =>
    Service.updateProfile({ actor: head, communityId: 1, version: 4, updates });

  test('a published page cannot lose its tagline or its story', async () => {
    CommunityProfile.findByCommunityId.mockResolvedValue(published);
    const message = 'A published page needs a tagline, a story and a cover';
    for (const updates of [
      { taglineTh: ' ' },
      { taglineTh: null },
      { storyEn: null },
      { storyEn: '', storyTh: '  ' }
    ]) {
      await expect(save(updates)).rejects.toMatchObject({ code: 'CONFLICT', message });
    }
    expect(CommunityProfile.update).not.toHaveBeenCalled();
    // Moving the text to the other language, or editing other fields, is fine.
    await save({ taglineTh: null, taglineEn: 'Tag' });
    await save({ storyEn: null, storyTh: 'เรื่อง' });
    await save({ scheduleTh: 'ทุกเสาร์' });
    expect(CommunityProfile.update).toHaveBeenCalledTimes(3);
  });

  test('a draft page may be emptied', async () => {
    CommunityProfile.findByCommunityId.mockResolvedValue({ ...published, glocalStatus: 'draft' });
    await expect(save({ taglineTh: null, storyEn: null })).resolves.toBeDefined();
  });

  test('changing a link to phone or email makes it private unless the request says otherwise', async () => {
    CommunityLink.findById.mockResolvedValue({
      id: 1,
      kind: 'other',
      value: '081 234 5678',
      isPublic: true
    });
    const update = (updates) =>
      Service.updateLink({ actor: head, communityId: 1, linkId: 1, updates });
    await update({ kind: 'phone' });
    await update({ kind: 'phone', isPublic: true });
    await update({ isPublic: true });
    CommunityLink.findById.mockResolvedValue({
      id: 1,
      kind: 'other',
      value: 'a@example.com',
      isPublic: true
    });
    await update({ kind: 'email' });
    CommunityLink.findById.mockResolvedValue({
      id: 1,
      kind: 'other',
      value: 'https://example.com',
      isPublic: false
    });
    await update({ kind: 'website' });
    CommunityLink.findById.mockResolvedValue({
      id: 1,
      kind: 'phone',
      value: '081 234 5678',
      isPublic: true
    });
    await update({ value: '082 234 5678' });
    const sent = CommunityLink.update.mock.calls.map(([input]) => input.updates);
    expect(sent).toEqual([
      { kind: 'phone', isPublic: false },
      { kind: 'phone', isPublic: true },
      { isPublic: true },
      { kind: 'email', isPublic: false },
      { kind: 'website' },
      { value: '082 234 5678' }
    ]);
  });

  test('a control character in a link value is a 400', async () => {
    for (const value of ['java\tscript:alert(1)', '\u0001javascript:alert(1)', 'a\nb']) {
      await expect(
        Service.createLink({ actor: head, communityId: 1, data: { kind: 'other', value } })
      ).rejects.toMatchObject({ code: 'VALIDATION' });
    }
  });

  test('only an image of the item role is removed with the item', async () => {
    CommunityTimelineItem.findById.mockResolvedValue({ id: 5, imageId: 9 });
    CommunityImage.findById.mockResolvedValue({
      imageId: 9,
      role: 'cover',
      relativePath: 'communities/1/cover/cover_a.jpg'
    });
    await Service.deleteTimelineItem({ actor: head, communityId: 1, itemId: 5 });
    expect(CommunityTimelineItem.deleteById).toHaveBeenCalled();
    expect(CommunityImage.deleteById).not.toHaveBeenCalled();
    expect(recordImageRetirement).not.toHaveBeenCalled();
    CommunityVideo.findById.mockResolvedValue({ id: 7, thumbnailImageId: 9 });
    await Service.deleteVideo({ actor: head, communityId: 1, videoId: 7 });
    expect(CommunityImage.deleteById).not.toHaveBeenCalled();
    expect(recordImageRetirement).not.toHaveBeenCalled();
  });
});
