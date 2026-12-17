jest.mock('../models/CommunityImage', () => ({
  findById: jest.fn(),
  deleteById: jest.fn()
}));
jest.mock('./ImageRetirementService', () => ({
  recordImageRetirement: jest.fn()
}));

const config = require('../config/env');
const CommunityImage = require('../models/CommunityImage');
const { recordImageRetirement } = require('./ImageRetirementService');
const { removeImageRow, retireImageFile } = require('./CommunityImageService');

const tx = { execute: jest.fn() };
const image = {
  imageId: 9,
  communityId: 1,
  role: 'timeline',
  relativePath: 'communities/1/timeline/a.jpg'
};

beforeEach(() => {
  jest.resetAllMocks();
  config.communityImages.retirementEnabled = true;
  CommunityImage.findById.mockResolvedValue(image);
  CommunityImage.deleteById.mockResolvedValue(true);
});

describe('retireImageFile', () => {
  test('queues the file for delayed removal on the caller transaction', async () => {
    await retireImageFile({ communityId: 1, relativePath: image.relativePath }, { tx });
    expect(recordImageRetirement).toHaveBeenCalledWith(
      {
        resource: 'community',
        resourceId: 1,
        relativePath: image.relativePath
      },
      { tx }
    );
  });

  test('queues nothing while retirement is off', async () => {
    config.communityImages.retirementEnabled = false;
    await retireImageFile({ communityId: 1, relativePath: image.relativePath }, { tx });
    expect(recordImageRetirement).not.toHaveBeenCalled();
  });
});

describe('removeImageRow', () => {
  test('deletes the locked row and retires its file', async () => {
    await expect(
      removeImageRow({ communityId: 1, imageId: 9, role: 'timeline' }, { tx })
    ).resolves.toEqual(image);
    expect(CommunityImage.findById).toHaveBeenCalledWith(
      { communityId: 1, imageId: 9 },
      { tx, lock: 'update' }
    );
    expect(CommunityImage.deleteById).toHaveBeenCalledWith({ communityId: 1, imageId: 9 }, { tx });
    expect(recordImageRetirement).toHaveBeenCalledWith(
      {
        resource: 'community',
        resourceId: 1,
        relativePath: image.relativePath
      },
      { tx }
    );
  });

  test('leaves a row of another role alone', async () => {
    await expect(
      removeImageRow({ communityId: 1, imageId: 9, role: 'cover' }, { tx })
    ).resolves.toBeNull();
    expect(CommunityImage.deleteById).not.toHaveBeenCalled();
    expect(recordImageRetirement).not.toHaveBeenCalled();
  });

  test('does nothing without an id or without a row', async () => {
    await expect(
      removeImageRow({ communityId: 1, imageId: null, role: 'timeline' }, { tx })
    ).resolves.toBeNull();
    expect(CommunityImage.findById).not.toHaveBeenCalled();
    CommunityImage.findById.mockResolvedValue(null);
    await expect(
      removeImageRow({ communityId: 1, imageId: 9, role: 'timeline' }, { tx })
    ).resolves.toBeNull();
    expect(CommunityImage.deleteById).not.toHaveBeenCalled();
  });

  test('queues nothing while retirement is off, but still deletes the row', async () => {
    config.communityImages.retirementEnabled = false;
    await removeImageRow({ communityId: 1, imageId: 9, role: 'timeline' }, { tx });
    expect(CommunityImage.deleteById).toHaveBeenCalled();
    expect(recordImageRetirement).not.toHaveBeenCalled();
  });
});
