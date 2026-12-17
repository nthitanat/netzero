const crypto = require('crypto');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const config = require('../config/env');
const imageStorage = require('./courseImageStorage');
const store = require('./imageFileStore');

const UUID = '11111111-2222-4333-8444-555555555555';
let uploadRoot;
let originalUploadDir;

beforeEach(async () => {
  originalUploadDir = config.upload.dir;
  uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'netzero-course-image-test-'));
  config.upload.dir = uploadRoot;
});

afterEach(async () => {
  jest.restoreAllMocks();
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

test('commits under courses/<id>/<role>/ with a <role>_<uuid> name', async () => {
  const uploaded = await imageStorage.commitUpload({
    file: await stage(),
    courseId: 7,
    role: 'video_thumbnail'
  });
  expect(uploaded.storagePath).toMatch(
    /^courses\/7\/video_thumbnail\/video_thumbnail_[0-9a-f-]{36}\.jpg$/
  );
  expect(uploaded).toMatchObject({ mimetype: 'image/jpeg', width: 3, height: 2 });
  await expect(fs.access(path.join(uploadRoot, uploaded.storagePath))).resolves.toBeUndefined();
  await imageStorage.discardStoredImage(uploaded.storagePath);
  await expect(fs.access(path.join(uploadRoot, uploaded.storagePath))).rejects.toMatchObject({
    code: 'ENOENT'
  });
});

test('refuses a role it does not know', async () => {
  expect(imageStorage.ROLES).toEqual(['thumbnail', 'banner', 'video_thumbnail']);
  await expect(
    imageStorage.commitUpload({ file: await stage(), courseId: 7, role: '../x' })
  ).rejects.toThrow('Unknown course image role');
  await expect(
    imageStorage.commitUpload({ file: await stage(), courseId: 7, role: 'gallery' })
  ).rejects.toThrow('Unknown course image role');
});

test('never replaces an existing file', async () => {
  const directory = path.join(uploadRoot, 'courses', '7', 'thumbnail');
  await fs.mkdir(directory, { recursive: true });
  const existing = path.join(directory, `thumbnail_${UUID}.jpg`);
  await fs.writeFile(existing, 'existing bytes');
  jest.spyOn(crypto, 'randomUUID').mockReturnValue(UUID);

  await expect(
    imageStorage.commitUpload({ file: await stage('b.upload'), courseId: 7, role: 'thumbnail' })
  ).rejects.toMatchObject({ code: 'EEXIST' });

  expect(await fs.readFile(existing, 'utf8')).toBe('existing bytes');
  expect(await fs.readdir(directory)).toEqual([`thumbnail_${UUID}.jpg`]);
});

test('the retired pattern accepts only generated names of that course and role', async () => {
  const retire = (relativePath, resourceId = 7) =>
    store.discardRetiredImage({ resource: 'courses', resourceId, relativePath });
  const place = async (relativePath) => {
    const target = path.join(uploadRoot, relativePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, 'bytes');
    return target;
  };
  const generated = await place(`courses/7/thumbnail/thumbnail_${UUID}.jpg`);
  const wrongRole = await place(`courses/7/thumbnail/banner_${UUID}.jpg`);
  const legacy = await place('courses/7/thumbnail/thumbnail_1.jpg');
  const otherCourse = await place(`courses/8/thumbnail/thumbnail_${UUID}.jpg`);
  const unknownRole = await place(`courses/7/secret/secret_${UUID}.jpg`);

  expect(await retire(`courses/7/thumbnail/banner_${UUID}.jpg`)).toBe(false);
  expect(await retire('courses/7/thumbnail/thumbnail_1.jpg')).toBe(false);
  expect(await retire(`courses/8/thumbnail/thumbnail_${UUID}.jpg`)).toBe(false);
  expect(await retire(`courses/7/secret/secret_${UUID}.jpg`)).toBe(false);
  expect(await retire(`courses/7/thumbnail/thumbnail_${UUID}.jpg`, 8)).toBe(false);
  for (const kept of [wrongRole, legacy, otherCourse, unknownRole, generated]) {
    await expect(fs.access(kept)).resolves.toBeUndefined();
  }
  expect(await retire(`courses/7/thumbnail/thumbnail_${UUID}.jpg`)).toBe(true);
  await expect(fs.access(generated)).rejects.toMatchObject({ code: 'ENOENT' });
});
