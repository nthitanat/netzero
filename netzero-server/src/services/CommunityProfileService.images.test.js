jest.mock('../models/Community', () => ({ findById: jest.fn(), lockForShare: jest.fn() }));
jest.mock('../models/CommunityMember', () => ({ findRole: jest.fn(), findPublicPhoto: jest.fn() }));
jest.mock('../models/CommunityProfile', () => ({
  findByCommunityId: jest.fn(),
  insertDefault: jest.fn()
}));
jest.mock('../models/CommunityImage', () => ({
  findById: jest.fn(),
  findCover: jest.fn(),
  insert: jest.fn(),
  replaceFile: jest.fn(),
  countGallery: jest.fn(),
  nextGalleryPosition: jest.fn(),
  listGallery: jest.fn(),
  reorderGallery: jest.fn(),
  updateAlt: jest.fn(),
  deleteById: jest.fn()
}));
const mockItemModel = () => ({ findById: jest.fn(), update: jest.fn() });
jest.mock('../models/CommunityTimelineItem', () => mockItemModel());
jest.mock('../models/CommunityVideo', () => mockItemModel());
jest.mock('../models/CommunityLink', () => ({}));
jest.mock('../config/database', () => ({
  withTransaction: jest.fn(),
  withDatabaseRead: jest.fn()
}));
jest.mock('./ImageRetirementService', () => ({ recordImageRetirement: jest.fn() }));
jest.mock('../adapters/communityImageStorage', () => ({
  commitUpload: jest.fn(),
  discardStoredImage: jest.fn(),
  discardUploads: jest.fn(),
  resolveStoragePath: jest.fn((relativePath) => `/uploads/${relativePath}`)
}));

const config = require('../config/env');
const Community = require('../models/Community');
const CommunityMember = require('../models/CommunityMember');
const CommunityProfile = require('../models/CommunityProfile');
const CommunityImage = require('../models/CommunityImage');
const CommunityTimelineItem = require('../models/CommunityTimelineItem');
const CommunityVideo = require('../models/CommunityVideo');
const { withTransaction, withDatabaseRead } = require('../config/database');
const { recordImageRetirement } = require('./ImageRetirementService');
const imageStorage = require('../adapters/communityImageStorage');
const Service = require('./CommunityProfileService');

const tx = { execute: jest.fn() };
const admin = { userId: 3, role: 'admin' };
const head = { userId: 4, role: 'seller' };
const member = { userId: 6, role: 'user' };
const community = { communityId: 1, slug: 'alpha', status: 'active' };
const profile = { communityId: 1, version: 2, glocalStatus: 'draft' };
const file = { path: '/uploads/staging/a.upload', mimetype: 'image/png' };
const stored = (name, extra = {}) => ({
  filename: name,
  storagePath: `communities/1/cover/${name}`,
  mimetype: 'image/png',
  size: 10,
  width: 8,
  height: 6,
  ...extra
});
const image = (imageId, role, extra = {}) => ({
  imageId,
  communityId: 1,
  role,
  displayPosition: role === 'gallery' ? imageId : null,
  relativePath: `communities/1/${role}/${role}_${imageId}.png`,
  mimetype: 'image/png',
  version: 1,
  altTh: null,
  altEn: null,
  ...extra
});

function actAs(actor, role = null, status = 'active') {
  const row = { ...community, status };
  Community.lockForShare.mockResolvedValue(row);
  Community.findById.mockResolvedValue(row);
  CommunityMember.findRole.mockResolvedValue(actor.role === 'admin' ? null : role);
}

beforeEach(() => {
  jest.resetAllMocks();
  config.communityImages.retirementEnabled = true;
  config.communityImages.uploadsEnabled = true;
  withTransaction.mockImplementation((operation) => operation(tx));
  withDatabaseRead.mockImplementation((operation) => operation(tx));
  imageStorage.resolveStoragePath.mockImplementation((relativePath) => `/uploads/${relativePath}`);
  imageStorage.discardStoredImage.mockResolvedValue();
  imageStorage.discardUploads.mockResolvedValue();
  actAs(head, 'head');
  CommunityProfile.findByCommunityId.mockResolvedValue(profile);
  CommunityImage.findCover.mockResolvedValue([]);
  CommunityImage.insert.mockResolvedValue(50);
  CommunityImage.countGallery.mockResolvedValue(0);
  CommunityImage.nextGalleryPosition.mockResolvedValue(1);
  CommunityImage.listGallery.mockResolvedValue([]);
  CommunityImage.deleteById.mockResolvedValue(true);
  CommunityImage.findById.mockImplementation(async ({ imageId }) => image(imageId, 'cover'));
  imageStorage.commitUpload.mockImplementation(async ({ role }) =>
    stored(`${role}_new.png`, { storagePath: `communities/1/${role}/${role}_new.png` })
  );
});

// The last call: admission runs the same reads once before the write transaction.
const order = (mock) => mock.mock.invocationCallOrder.at(-1);

describe('authorizeCommunityImageUpload', () => {
  test('refuses while uploads are switched off, before reading anything', async () => {
    config.communityImages.uploadsEnabled = false;
    await expect(
      Service.authorizeCommunityImageUpload({ actor: head, communityId: 1 })
    ).rejects.toMatchObject({ code: 'EXTERNAL', statusCode: 503 });
    expect(Community.findById).not.toHaveBeenCalled();
  });

  test('an unknown community is 404, a stranger or a plain member 403', async () => {
    Community.findById.mockResolvedValue(null);
    await expect(
      Service.authorizeCommunityImageUpload({ actor: head, communityId: 1 })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    actAs(member, 'member');
    await expect(
      Service.authorizeCommunityImageUpload({ actor: member, communityId: 1 })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    actAs(member, null);
    await expect(
      Service.authorizeCommunityImageUpload({ actor: member, communityId: 1 })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  test('a head and an admin pass; a head of an archived community gets 409, an admin passes', async () => {
    await expect(
      Service.authorizeCommunityImageUpload({ actor: head, communityId: 1 })
    ).resolves.toBeUndefined();
    actAs(admin, null);
    await expect(
      Service.authorizeCommunityImageUpload({ actor: admin, communityId: 1 })
    ).resolves.toBeUndefined();
    actAs(head, 'head', 'archived');
    await expect(
      Service.authorizeCommunityImageUpload({ actor: head, communityId: 1 })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    actAs(admin, null, 'archived');
    await expect(
      Service.authorizeCommunityImageUpload({ actor: admin, communityId: 1 })
    ).resolves.toBeUndefined();
  });

  test('a full gallery is refused before the parser stores anything', async () => {
    CommunityImage.countGallery.mockResolvedValue(59);
    await expect(
      Service.authorizeCommunityImageUpload({ actor: head, communityId: 1, role: 'gallery' })
    ).resolves.toBeUndefined();
    CommunityImage.countGallery.mockResolvedValue(60);
    await expect(
      Service.authorizeCommunityImageUpload({ actor: head, communityId: 1, role: 'gallery' })
    ).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });
    CommunityImage.countGallery.mockClear();
    await Service.authorizeCommunityImageUpload({ actor: head, communityId: 1, role: 'cover' });
    expect(CommunityImage.countGallery).not.toHaveBeenCalled();
  });

  test('an item upload needs the timeline item or the video to exist', async () => {
    CommunityTimelineItem.findById.mockResolvedValue(null);
    await expect(
      Service.authorizeCommunityImageUpload({
        actor: head,
        communityId: 1,
        role: 'timeline',
        ownerId: 5
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    CommunityVideo.findById.mockResolvedValue({ id: 7 });
    await expect(
      Service.authorizeCommunityImageUpload({
        actor: head,
        communityId: 1,
        role: 'video_thumbnail',
        ownerId: 7
      })
    ).resolves.toBeUndefined();
    expect(CommunityVideo.findById).toHaveBeenCalledWith({ communityId: 1, id: 7 }, { tx });
  });
});

describe('uploadCover', () => {
  test('stores a first cover and answers with the stored row, taking the locks in order', async () => {
    CommunityImage.findById.mockResolvedValue(image(50, 'cover', { version: 1 }));
    const result = await Service.uploadCover({
      actor: head,
      communityId: 1,
      files: [file]
    });
    expect(imageStorage.commitUpload).toHaveBeenCalledWith({
      file,
      communityId: 1,
      role: 'cover'
    });
    expect(CommunityImage.insert).toHaveBeenCalledWith(
      {
        communityId: 1,
        role: 'cover',
        relativePath: 'communities/1/cover/cover_new.png',
        mimetype: 'image/png',
        size: 10,
        width: 8,
        height: 6,
        uploadedBy: 4
      },
      { tx }
    );
    expect(result.image).toMatchObject({ imageId: 50, version: 1 });
    expect(result.file.filename).toBe('cover_new.png');
    expect(recordImageRetirement).not.toHaveBeenCalled();
    // community FOR SHARE -> member row -> profile row FOR UPDATE -> image rows
    expect(order(Community.lockForShare)).toBeLessThan(order(CommunityMember.findRole));
    expect(order(CommunityMember.findRole)).toBeLessThan(order(CommunityProfile.insertDefault));
    expect(order(CommunityProfile.findByCommunityId)).toBeLessThan(order(CommunityImage.findCover));
    expect(CommunityProfile.findByCommunityId).toHaveBeenCalledWith(1, { tx, lock: 'update' });
    expect(CommunityImage.findCover).toHaveBeenCalledWith([1], { tx, lock: 'update' });
    expect(order(CommunityImage.findCover)).toBeLessThan(order(CommunityImage.insert));
    expect(imageStorage.discardStoredImage).not.toHaveBeenCalled();
  });

  test('replacing a cover keeps its row, raises the version and retires the old file in the same transaction', async () => {
    const old = image(9, 'cover', { version: 3 });
    CommunityImage.findCover.mockResolvedValue([old]);
    CommunityImage.findById.mockResolvedValue({ ...old, version: 4 });
    const result = await Service.uploadCover({ actor: admin, communityId: 1, files: [file] });
    expect(CommunityImage.insert).not.toHaveBeenCalled();
    expect(CommunityImage.replaceFile).toHaveBeenCalledWith(
      {
        communityId: 1,
        imageId: 9,
        relativePath: 'communities/1/cover/cover_new.png',
        mimetype: 'image/png',
        size: 10,
        width: 8,
        height: 6,
        uploadedBy: 3
      },
      { tx }
    );
    expect(recordImageRetirement).toHaveBeenCalledWith(
      { resource: 'community', resourceId: 1, relativePath: old.relativePath },
      { tx }
    );
    expect(result.image.version).toBe(4);
    expect(imageStorage.discardStoredImage).not.toHaveBeenCalled();
  });

  test('nothing is retired while retirement is off', async () => {
    config.communityImages.retirementEnabled = false;
    CommunityImage.findCover.mockResolvedValue([image(9, 'cover')]);
    await Service.uploadCover({ actor: head, communityId: 1, files: [file] });
    expect(CommunityImage.replaceFile).toHaveBeenCalled();
    expect(recordImageRetirement).not.toHaveBeenCalled();
  });

  test('no file is a 400 and the staged upload is discarded', async () => {
    await expect(
      Service.uploadCover({ actor: head, communityId: 1, files: [] })
    ).rejects.toMatchObject({ code: 'VALIDATION', message: 'No file uploaded' });
    expect(imageStorage.commitUpload).not.toHaveBeenCalled();
    expect(imageStorage.discardUploads).toHaveBeenCalledWith([]);
  });

  test('a failed write discards the committed file and the staged upload', async () => {
    CommunityImage.insert.mockRejectedValue(new Error('insert failed'));
    await expect(
      Service.uploadCover({ actor: head, communityId: 1, files: [file] })
    ).rejects.toThrow('insert failed');
    expect(imageStorage.discardStoredImage).toHaveBeenCalledWith(
      'communities/1/cover/cover_new.png'
    );
    expect(imageStorage.discardUploads).toHaveBeenCalledWith([file]);
  });

  test('an unknown commit outcome keeps the committed file', async () => {
    withTransaction.mockImplementationOnce(async (operation) => {
      await operation(tx);
      throw Object.assign(new Error('commit acknowledgement lost'), { commitOutcomeUnknown: true });
    });
    await expect(
      Service.uploadCover({ actor: head, communityId: 1, files: [file] })
    ).rejects.toThrow('commit acknowledgement lost');
    expect(imageStorage.discardStoredImage).not.toHaveBeenCalled();
    expect(imageStorage.discardUploads).toHaveBeenCalledWith([file]);
  });

  test('a file Sharp refuses is a 400', async () => {
    imageStorage.commitUpload.mockRejectedValue(
      Object.assign(new Error('Invalid image'), { code: 'INVALID_IMAGE' })
    );
    await expect(
      Service.uploadCover({ actor: head, communityId: 1, files: [file] })
    ).rejects.toMatchObject({ code: 'VALIDATION', statusCode: 400 });
    expect(CommunityImage.insert).not.toHaveBeenCalled();
  });

  test('rights are checked again inside the transaction', async () => {
    actAs(member, 'member');
    await expect(
      Service.uploadCover({ actor: member, communityId: 1, files: [file] })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(imageStorage.commitUpload).not.toHaveBeenCalled();
  });

  test('uploads are refused while the switch is off, and the staged file is discarded', async () => {
    config.communityImages.uploadsEnabled = false;
    await expect(
      Service.uploadCover({ actor: head, communityId: 1, files: [file] })
    ).rejects.toMatchObject({ code: 'EXTERNAL' });
    expect(imageStorage.discardUploads).toHaveBeenCalledWith([file]);
  });
});

describe('uploadGalleryImages', () => {
  const files = [file, { ...file, path: '/uploads/staging/b.upload' }];

  test('appends the files in order after the last position, counting under the profile lock', async () => {
    CommunityImage.countGallery.mockResolvedValue(3);
    CommunityImage.nextGalleryPosition.mockResolvedValue(4);
    CommunityImage.insert.mockResolvedValueOnce(51).mockResolvedValueOnce(52);
    imageStorage.commitUpload
      .mockResolvedValueOnce(stored('a.png', { storagePath: 'communities/1/gallery/a.png' }))
      .mockResolvedValueOnce(stored('b.png', { storagePath: 'communities/1/gallery/b.png' }));
    CommunityImage.findById.mockImplementation(async ({ imageId }) =>
      image(imageId, 'gallery', { displayPosition: imageId - 47 })
    );
    const result = await Service.uploadGalleryImages({ actor: head, communityId: 1, files });
    expect(
      CommunityImage.insert.mock.calls.map(([row]) => [row.role, row.displayPosition])
    ).toEqual([
      ['gallery', 4],
      ['gallery', 5]
    ]);
    expect(result.map((entry) => entry.image.imageId)).toEqual([51, 52]);
    expect(result.map((entry) => entry.file.filename)).toEqual(['a.png', 'b.png']);
    expect(order(CommunityProfile.findByCommunityId)).toBeLessThan(
      order(CommunityImage.countGallery)
    );
    expect(order(CommunityImage.countGallery)).toBeLessThan(
      order(CommunityImage.nextGalleryPosition)
    );
    expect(order(CommunityImage.nextGalleryPosition)).toBeLessThan(order(CommunityImage.insert));
  });

  test('a gallery stops at 60: the batch that would pass it is refused with 409 and no file stays', async () => {
    CommunityImage.countGallery.mockResolvedValue(59);
    await expect(
      Service.uploadGalleryImages({ actor: head, communityId: 1, files })
    ).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });
    expect(CommunityImage.insert).not.toHaveBeenCalled();
    expect(imageStorage.discardStoredImage).toHaveBeenCalledTimes(2);
    expect(imageStorage.discardUploads).toHaveBeenCalledWith(files);
  });

  test('exactly 60 is allowed', async () => {
    CommunityImage.countGallery.mockResolvedValue(58);
    CommunityImage.insert.mockResolvedValueOnce(51).mockResolvedValueOnce(52);
    await expect(
      Service.uploadGalleryImages({ actor: head, communityId: 1, files })
    ).resolves.toHaveLength(2);
  });

  test('one refused file discards the files already committed and writes no row', async () => {
    imageStorage.commitUpload
      .mockResolvedValueOnce(stored('a.png', { storagePath: 'communities/1/gallery/a.png' }))
      .mockRejectedValueOnce(Object.assign(new Error('bad'), { code: 'INVALID_IMAGE' }));
    await expect(
      Service.uploadGalleryImages({ actor: head, communityId: 1, files })
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(CommunityImage.insert).not.toHaveBeenCalled();
    expect(imageStorage.discardStoredImage).toHaveBeenCalledWith('communities/1/gallery/a.png');
  });

  test('no files is a 400', async () => {
    await expect(
      Service.uploadGalleryImages({ actor: head, communityId: 1, files: [] })
    ).rejects.toMatchObject({ code: 'VALIDATION', message: 'No files uploaded' });
  });

  test('an unknown commit outcome keeps every committed file', async () => {
    withTransaction.mockImplementationOnce(async (operation) => {
      await operation(tx);
      throw Object.assign(new Error('lost'), { commitOutcomeUnknown: true });
    });
    await expect(
      Service.uploadGalleryImages({ actor: head, communityId: 1, files })
    ).rejects.toThrow('lost');
    expect(imageStorage.discardStoredImage).not.toHaveBeenCalled();
  });
});

describe('gallery order, alt text and deletion', () => {
  const gallery = [image(1, 'gallery'), image(2, 'gallery'), image(3, 'gallery')];

  test('the order must list every gallery image exactly once', async () => {
    CommunityImage.listGallery.mockResolvedValue(gallery);
    for (const imageIds of [
      [1, 2],
      [1, 2, 3, 4],
      [1, 1, 2],
      [1, 2, 9]
    ]) {
      await expect(
        Service.reorderGallery({ actor: head, communityId: 1, imageIds })
      ).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });
    }
    expect(CommunityImage.reorderGallery).not.toHaveBeenCalled();
  });

  test('a full order numbers the gallery in the given order and answers with it', async () => {
    CommunityImage.listGallery.mockResolvedValue(gallery);
    const result = await Service.reorderGallery({
      actor: head,
      communityId: 1,
      imageIds: [3, 1, 2]
    });
    expect(CommunityImage.reorderGallery).toHaveBeenCalledWith(
      { communityId: 1, imageIds: [3, 1, 2] },
      { tx }
    );
    expect(result).toBe(gallery);
    expect(order(CommunityProfile.findByCommunityId)).toBeLessThan(
      order(CommunityImage.reorderGallery)
    );
  });

  test('an empty gallery has an empty order', async () => {
    await expect(
      Service.reorderGallery({ actor: head, communityId: 1, imageIds: [] })
    ).resolves.toEqual([]);
  });

  test('alt text keeps the side the request does not name, blanks become null and null clears both', async () => {
    CommunityImage.findById.mockResolvedValue(image(1, 'gallery', { altTh: 'เก่า', altEn: 'old' }));
    await Service.updateImageAlt({
      actor: head,
      communityId: 1,
      imageId: 1,
      updates: { altEn: ' New ' }
    });
    expect(CommunityImage.updateAlt).toHaveBeenLastCalledWith(
      { communityId: 1, imageId: 1, altTh: 'เก่า', altEn: 'New' },
      { tx }
    );
    await Service.updateImageAlt({
      actor: head,
      communityId: 1,
      imageId: 1,
      updates: { altTh: '  ', altEn: 'new' }
    });
    expect(CommunityImage.updateAlt).toHaveBeenLastCalledWith(
      { communityId: 1, imageId: 1, altTh: null, altEn: 'new' },
      { tx }
    );
    await Service.updateImageAlt({
      actor: head,
      communityId: 1,
      imageId: 1,
      updates: { altTh: null, altEn: null }
    });
    expect(CommunityImage.updateAlt).toHaveBeenLastCalledWith(
      { communityId: 1, imageId: 1, altTh: null, altEn: null },
      { tx }
    );
  });

  test('alt text of an unknown image or a member photo is 404', async () => {
    CommunityImage.findById.mockResolvedValue(null);
    await expect(
      Service.updateImageAlt({ actor: head, communityId: 1, imageId: 1, updates: { altTh: 'x' } })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    CommunityImage.findById.mockResolvedValue(image(1, 'person'));
    await expect(
      Service.updateImageAlt({ actor: head, communityId: 1, imageId: 1, updates: { altTh: 'x' } })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(CommunityImage.updateAlt).not.toHaveBeenCalled();
  });

  test('deleting a gallery image retires its file and closes the position gap', async () => {
    CommunityImage.findById.mockResolvedValue(gallery[1]);
    CommunityImage.listGallery.mockResolvedValue([gallery[0], gallery[2]]);
    await Service.deleteGalleryImage({ actor: head, communityId: 1, imageId: 2 });
    expect(CommunityImage.deleteById).toHaveBeenCalledWith({ communityId: 1, imageId: 2 }, { tx });
    expect(recordImageRetirement).toHaveBeenCalledWith(
      { resource: 'community', resourceId: 1, relativePath: gallery[1].relativePath },
      { tx }
    );
    expect(CommunityImage.reorderGallery).toHaveBeenCalledWith(
      { communityId: 1, imageIds: [1, 3] },
      { tx }
    );
    expect(order(CommunityImage.deleteById)).toBeLessThan(order(CommunityImage.reorderGallery));
  });

  test('a cover is never removed, only replaced', async () => {
    CommunityImage.findById.mockResolvedValue(image(9, 'cover'));
    await expect(
      Service.deleteGalleryImage({ actor: head, communityId: 1, imageId: 9 })
    ).rejects.toMatchObject({ code: 'CONFLICT', statusCode: 409 });
    expect(CommunityImage.deleteById).not.toHaveBeenCalled();
  });

  test('an image in use is removed through its owner', async () => {
    for (const role of ['timeline', 'video_thumbnail', 'person']) {
      CommunityImage.findById.mockResolvedValue(image(9, role));
      await expect(
        Service.deleteGalleryImage({ actor: head, communityId: 1, imageId: 9 })
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        statusCode: 409,
        message: expect.stringMatching(/through its owner/)
      });
    }
    expect(CommunityImage.deleteById).not.toHaveBeenCalled();
    expect(recordImageRetirement).not.toHaveBeenCalled();
  });

  test('an unknown image is 404, and a head of an archived community gets 409 on every write', async () => {
    CommunityImage.findById.mockResolvedValue(null);
    await expect(
      Service.deleteGalleryImage({ actor: head, communityId: 1, imageId: 9 })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    actAs(head, 'head', 'archived');
    for (const call of [
      () => Service.deleteGalleryImage({ actor: head, communityId: 1, imageId: 9 }),
      () => Service.reorderGallery({ actor: head, communityId: 1, imageIds: [] }),
      () =>
        Service.updateImageAlt({
          actor: head,
          communityId: 1,
          imageId: 9,
          updates: { altTh: 'x' }
        }),
      () => Service.uploadCover({ actor: head, communityId: 1, files: [file] }),
      () => Service.uploadGalleryImages({ actor: head, communityId: 1, files: [file] })
    ]) {
      await expect(call()).rejects.toMatchObject({ code: 'CONFLICT' });
    }
  });
});

describe('timeline images and video thumbnails', () => {
  const item = { id: 5, communityId: 1, imageId: null, titleTh: 'x' };
  const video = { id: 7, communityId: 1, thumbnailImageId: null, titleTh: 'x' };

  test('a first timeline image is inserted and linked to its item', async () => {
    CommunityTimelineItem.findById.mockResolvedValue(item);
    CommunityImage.findById.mockResolvedValue(image(50, 'timeline'));
    const result = await Service.uploadTimelineImage({
      actor: head,
      communityId: 1,
      itemId: 5,
      files: [file]
    });
    expect(imageStorage.commitUpload).toHaveBeenCalledWith({
      file,
      communityId: 1,
      role: 'timeline'
    });
    expect(CommunityImage.insert).toHaveBeenCalledWith(
      expect.objectContaining({ communityId: 1, role: 'timeline', uploadedBy: 4 }),
      { tx }
    );
    expect(CommunityTimelineItem.update).toHaveBeenCalledWith(
      { communityId: 1, id: 5, updates: { imageId: 50 } },
      { tx }
    );
    expect(result.item).toMatchObject({ id: 5 });
    expect(result.image.imageId).toBe(50);
  });

  test('replacing a timeline image keeps the row, raises the version and retires the old file', async () => {
    const old = image(11, 'timeline');
    CommunityTimelineItem.findById.mockResolvedValue({ ...item, imageId: 11 });
    CommunityImage.findById.mockResolvedValue(old);
    await Service.uploadTimelineImage({ actor: head, communityId: 1, itemId: 5, files: [file] });
    expect(CommunityImage.insert).not.toHaveBeenCalled();
    expect(CommunityImage.replaceFile).toHaveBeenCalledWith(
      expect.objectContaining({ communityId: 1, imageId: 11 }),
      { tx }
    );
    expect(recordImageRetirement).toHaveBeenCalledWith(
      { resource: 'community', resourceId: 1, relativePath: old.relativePath },
      { tx }
    );
    expect(CommunityTimelineItem.update).not.toHaveBeenCalled();
  });

  test('an unknown item discards the file', async () => {
    CommunityTimelineItem.findById.mockResolvedValue(null);
    await expect(
      Service.uploadTimelineImage({ actor: head, communityId: 1, itemId: 5, files: [file] })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(CommunityImage.insert).not.toHaveBeenCalled();
    expect(imageStorage.discardUploads).toHaveBeenCalledWith([file]);
  });

  test('removing a timeline image unlinks it, deletes the row and retires the file', async () => {
    CommunityTimelineItem.findById
      .mockResolvedValueOnce({ ...item, imageId: 11 })
      .mockResolvedValueOnce(item);
    CommunityImage.findById.mockResolvedValue(image(11, 'timeline'));
    const result = await Service.removeTimelineImage({ actor: head, communityId: 1, itemId: 5 });
    expect(CommunityTimelineItem.update).toHaveBeenCalledWith(
      { communityId: 1, id: 5, updates: { imageId: null } },
      { tx }
    );
    expect(CommunityImage.deleteById).toHaveBeenCalledWith({ communityId: 1, imageId: 11 }, { tx });
    expect(order(CommunityTimelineItem.update)).toBeLessThan(order(CommunityImage.deleteById));
    expect(recordImageRetirement).toHaveBeenCalledTimes(1);
    expect(result.image).toBeNull();
  });

  test('removing the image of an item with none is 404', async () => {
    CommunityTimelineItem.findById.mockResolvedValue(item);
    await expect(
      Service.removeTimelineImage({ actor: head, communityId: 1, itemId: 5 })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('a video thumbnail is inserted, linked, replaced and removed the same way', async () => {
    CommunityVideo.findById.mockResolvedValue(video);
    CommunityImage.findById.mockResolvedValue(image(50, 'video_thumbnail'));
    const result = await Service.uploadVideoThumbnail({
      actor: head,
      communityId: 1,
      videoId: 7,
      files: [file]
    });
    expect(CommunityVideo.update).toHaveBeenCalledWith(
      { communityId: 1, id: 7, updates: { thumbnailImageId: 50 } },
      { tx }
    );
    expect(result.item).toMatchObject({ id: 7 });

    CommunityVideo.findById.mockResolvedValue({ ...video, thumbnailImageId: 12 });
    CommunityImage.findById.mockResolvedValue(image(12, 'video_thumbnail'));
    await Service.uploadVideoThumbnail({ actor: head, communityId: 1, videoId: 7, files: [file] });
    expect(CommunityImage.replaceFile).toHaveBeenCalledWith(
      expect.objectContaining({ imageId: 12 }),
      { tx }
    );
    expect(recordImageRetirement).toHaveBeenCalledTimes(1);

    CommunityImage.deleteById.mockClear();
    CommunityVideo.update.mockClear();
    CommunityVideo.findById.mockResolvedValue({ ...video, thumbnailImageId: 12 });
    await Service.removeVideoThumbnail({ actor: head, communityId: 1, videoId: 7 });
    expect(CommunityVideo.update).toHaveBeenCalledWith(
      { communityId: 1, id: 7, updates: { thumbnailImageId: null } },
      { tx }
    );
    expect(CommunityImage.deleteById).toHaveBeenCalledWith({ communityId: 1, imageId: 12 }, { tx });
    expect(recordImageRetirement).toHaveBeenCalledTimes(2);
  });
});

describe('getPublicImage (design 6.2)', () => {
  const read = (imageId = 9) => Service.getPublicImage({ communityId: 1, imageId });

  test('serves the file of an image of an active community, published or not', async () => {
    CommunityImage.findById.mockResolvedValue(image(9, 'gallery', { version: 4 }));
    await expect(read()).resolves.toEqual({
      filePath: '/uploads/communities/1/gallery/gallery_9.png',
      mimetype: 'image/png',
      version: 4
    });
    expect(CommunityProfile.findByCommunityId).not.toHaveBeenCalled();
  });

  test('an archived community serves nothing', async () => {
    actAs(admin, null, 'archived');
    CommunityImage.findById.mockResolvedValue(image(9, 'cover'));
    await expect(read()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('an unknown community or image is 404', async () => {
    Community.findById.mockResolvedValue(null);
    await expect(read()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    Community.findById.mockResolvedValue(community);
    CommunityImage.findById.mockResolvedValue(null);
    await expect(read()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  test('a person image is served only while its member is shown', async () => {
    CommunityImage.findById.mockResolvedValue(image(9, 'person'));
    CommunityMember.findPublicPhoto.mockResolvedValue(null);
    await expect(read()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(CommunityMember.findPublicPhoto).toHaveBeenCalledWith(
      { communityId: 1, imageId: 9 },
      { tx }
    );
    CommunityMember.findPublicPhoto.mockResolvedValue({ memberId: 3 });
    await expect(read()).resolves.toMatchObject({ mimetype: 'image/png' });
  });

  test('an image of another role never asks about members', async () => {
    CommunityImage.findById.mockResolvedValue(image(9, 'timeline'));
    await read();
    expect(CommunityMember.findPublicPhoto).not.toHaveBeenCalled();
  });
});
