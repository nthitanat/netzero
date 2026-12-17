const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const config = require('../config/env');
const imageStorage = require('./communityImageStorage');
const store = require('./imageFileStore');

const UUID = '11111111-2222-4333-8444-555555555555';
let uploadRoot;
let originalUploadDir;

beforeEach(async () => {
  originalUploadDir = config.upload.dir;
  uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'netzero-community-image-test-'));
  config.upload.dir = uploadRoot;
});

afterEach(async () => {
  config.upload.dir = originalUploadDir;
  await fs.rm(uploadRoot, { recursive: true, force: true });
});

async function stage(name = 'staged.upload') {
  const stagedPath = path.join(uploadRoot, name);
  await fs.writeFile(
    stagedPath,
    await sharp({ create: { width: 3, height: 2, channels: 3, background: 'red' } })
      .jpeg()
      .toBuffer()
  );
  return { path: stagedPath, mimetype: 'image/jpeg' };
}

test('commits under communities/<id>/<role>/ with a <role>_<uuid> name', async () => {
  const uploaded = await imageStorage.commitUpload({
    file: await stage(),
    communityId: 7,
    role: 'person'
  });
  expect(uploaded.storagePath).toMatch(/^communities\/7\/person\/person_[0-9a-f-]{36}\.jpg$/);
  expect(uploaded).toMatchObject({ mimetype: 'image/jpeg', width: 3, height: 2 });
  await expect(fs.access(path.join(uploadRoot, uploaded.storagePath))).resolves.toBeUndefined();
  await imageStorage.discardStoredImage(uploaded.storagePath);
  await expect(fs.access(path.join(uploadRoot, uploaded.storagePath))).rejects.toMatchObject({
    code: 'ENOENT'
  });
});

test('refuses a role it does not know', async () => {
  await expect(
    imageStorage.commitUpload({ file: await stage(), communityId: 7, role: '../x' })
  ).rejects.toThrow('Unknown community image role');
});

test('the retired pattern accepts only generated names of that community and role', async () => {
  const retire = (relativePath, resourceId = 7) =>
    store.discardRetiredImage({ resource: 'communities', resourceId, relativePath });
  const place = async (relativePath) => {
    const target = path.join(uploadRoot, relativePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, 'bytes');
    return target;
  };
  const generated = await place(`communities/7/person/person_${UUID}.jpg`);
  const thumbnail = await place(`communities/7/video_thumbnail/video_thumbnail_${UUID}.png`);
  const wrongRole = await place(`communities/7/person/cover_${UUID}.jpg`);
  const legacy = await place('communities/7/person/person_1.jpg');
  const otherCommunity = await place(`communities/8/person/person_${UUID}.jpg`);
  const unknownRole = await place(`communities/7/secret/secret_${UUID}.jpg`);

  expect(await retire(`communities/7/person/cover_${UUID}.jpg`)).toBe(false);
  expect(await retire('communities/7/person/person_1.jpg')).toBe(false);
  expect(await retire(`communities/8/person/person_${UUID}.jpg`)).toBe(false);
  expect(await retire(`communities/7/secret/secret_${UUID}.jpg`)).toBe(false);
  expect(await retire(`communities/7/person/person_${UUID}.jpg`, 8)).toBe(false);
  for (const kept of [wrongRole, legacy, otherCommunity, unknownRole, generated]) {
    await expect(fs.access(kept)).resolves.toBeUndefined();
  }
  expect(await retire(`communities/7/person/person_${UUID}.jpg`)).toBe(true);
  expect(await retire(`communities/7/video_thumbnail/video_thumbnail_${UUID}.png`)).toBe(true);
  await expect(fs.access(generated)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(fs.access(thumbnail)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('image retirement cleanup knows the community resource', async () => {
  // Loading the service must register the community pattern, or cleanup of community rows throws.
  let isolatedStore;
  jest.isolateModules(() => {
    jest.doMock('../config/database', () => ({ withDatabaseRead: jest.fn() }));
    jest.doMock('../models/ImageRetirement', () => ({}));
    isolatedStore = require('./imageFileStore');
    require('../services/ImageRetirementService');
  });
  await expect(
    isolatedStore.discardRetiredImage({
      resource: 'communities',
      resourceId: 1,
      relativePath: 'communities/1/person/nothing.jpg'
    })
  ).resolves.toBe(false);
});
