jest.mock('../config/database', () => ({ withDatabaseRead: jest.fn() }));
jest.mock('../models/ImageRetirement', () => ({
  enqueue: jest.fn(),
  acquireCleanupLock: jest.fn(),
  releaseCleanupLock: jest.fn(),
  listDue: jest.fn(),
  isReferenced: jest.fn(),
  markForReview: jest.fn(),
  postpone: jest.fn(),
  deleteById: jest.fn()
}));
jest.mock('../adapters/imageFileStore', () => ({ discardRetiredImage: jest.fn() }));
jest.mock('../adapters/productImageStorage', () => ({}));
jest.mock('../adapters/communityImageStorage', () => ({}));

const { withDatabaseRead } = require('../config/database');
const ImageRetirement = require('../models/ImageRetirement');
const store = require('../adapters/imageFileStore');
const { cleanup, recordImageRetirement } = require('./ImageRetirementService');

const tx = { execute: jest.fn() };
const due = (overrides = {}) => ({
  retirementId: 1,
  resource: 'product',
  resourceId: 2,
  relativePath: 'products/cover/2/cover_2_x.jpg',
  ...overrides
});

beforeEach(() => {
  jest.resetAllMocks();
  withDatabaseRead.mockImplementation((operation) => operation(tx));
  ImageRetirement.acquireCleanupLock.mockResolvedValue(true);
  ImageRetirement.isReferenced.mockResolvedValue(false);
});

test('records a retirement with the resource and a grace period', async () => {
  const before = Date.now();
  await recordImageRetirement(
    { resource: 'community', resourceId: 9, relativePath: 'communities/9/cover/a.jpg' },
    { tx }
  );
  const [row, context] = ImageRetirement.enqueue.mock.calls[0];
  expect(row).toMatchObject({
    resource: 'community',
    resourceId: 9,
    relativePath: 'communities/9/cover/a.jpg'
  });
  expect(row.deleteAfter.getTime()).toBeGreaterThanOrEqual(before + 24 * 60 * 60 * 1000);
  expect(context).toEqual({ tx });
});

test('a product row is checked against product images and discarded through the store', async () => {
  ImageRetirement.listDue.mockResolvedValue([due()]);
  store.discardRetiredImage.mockResolvedValue(true);

  await expect(cleanup({ dryRun: false })).resolves.toMatchObject({ examined: 1, removed: 1 });

  expect(ImageRetirement.isReferenced).toHaveBeenCalledWith(
    { resource: 'product', relativePath: 'products/cover/2/cover_2_x.jpg' },
    { tx }
  );
  expect(store.discardRetiredImage).toHaveBeenCalledWith({
    resource: 'products',
    resourceId: 2,
    relativePath: 'products/cover/2/cover_2_x.jpg'
  });
  expect(ImageRetirement.deleteById).toHaveBeenCalledWith(1, { tx });
});

test('a community row maps to the communities storage resource', async () => {
  ImageRetirement.listDue.mockResolvedValue([
    due({ resource: 'community', resourceId: 4, relativePath: 'communities/4/cover/cover_x.jpg' })
  ]);
  store.discardRetiredImage.mockResolvedValue(true);
  await cleanup({ dryRun: false });
  expect(ImageRetirement.isReferenced).toHaveBeenCalledWith(
    { resource: 'community', relativePath: 'communities/4/cover/cover_x.jpg' },
    { tx }
  );
  expect(store.discardRetiredImage).toHaveBeenCalledWith({
    resource: 'communities',
    resourceId: 4,
    relativePath: 'communities/4/cover/cover_x.jpg'
  });
});

test('a referenced path goes to review and is never discarded', async () => {
  ImageRetirement.listDue.mockResolvedValue([due()]);
  ImageRetirement.isReferenced.mockResolvedValue(true);
  await expect(cleanup({ dryRun: false })).resolves.toMatchObject({ needsReview: 1, removed: 0 });
  expect(store.discardRetiredImage).not.toHaveBeenCalled();
  expect(ImageRetirement.markForReview).toHaveBeenCalledWith(1, { tx });
});

test('a path the store refuses goes to review; a transient failure is postponed', async () => {
  ImageRetirement.listDue.mockResolvedValue([due(), due({ retirementId: 2 })]);
  store.discardRetiredImage
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'EBUSY' }));
  await expect(cleanup({ dryRun: false })).resolves.toMatchObject({ needsReview: 1, deferred: 1 });
  expect(ImageRetirement.markForReview).toHaveBeenCalledWith(1, { tx });
  expect(ImageRetirement.postpone).toHaveBeenCalledWith(2, { tx });
});

test('an unregistered resource fails the run and still releases the lock', async () => {
  ImageRetirement.listDue.mockResolvedValue([due()]);
  store.discardRetiredImage.mockRejectedValue(
    Object.assign(new Error('not registered'), { code: 'UNREGISTERED_IMAGE_RESOURCE' })
  );
  await expect(cleanup({ dryRun: false })).rejects.toMatchObject({
    code: 'UNREGISTERED_IMAGE_RESOURCE'
  });
  expect(ImageRetirement.postpone).not.toHaveBeenCalled();
  expect(ImageRetirement.releaseCleanupLock).toHaveBeenCalled();
});

test('a dry run only reports and the limit is validated', async () => {
  ImageRetirement.listDue.mockResolvedValue([due()]);
  await expect(cleanup()).resolves.toMatchObject({ examined: 1, removed: 0 });
  expect(store.discardRetiredImage).not.toHaveBeenCalled();
  await expect(cleanup({ limit: 0 })).rejects.toThrow(RangeError);
});
