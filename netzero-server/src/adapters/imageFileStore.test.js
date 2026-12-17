const crypto = require('crypto');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const config = require('../config/env');
const store = require('./imageFileStore');

const GENERATED = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
let uploadRoot;
let originalUploadDir;

beforeEach(async () => {
  originalUploadDir = config.upload.dir;
  uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'netzero-store-test-'));
  config.upload.dir = uploadRoot;
});

afterEach(async () => {
  jest.restoreAllMocks();
  config.upload.dir = originalUploadDir;
  await fs.rm(uploadRoot, { recursive: true, force: true });
});

async function stage(name, bytes) {
  const staged = path.join(uploadRoot, name);
  await fs.writeFile(staged, bytes);
  return { path: staged, mimetype: 'image/jpeg' };
}

function redJpeg() {
  return sharp({ create: { width: 3, height: 2, channels: 3, background: 'red' } })
    .jpeg()
    .toBuffer();
}

test('commits under the given directory with a generated name', async () => {
  const file = await stage('a.upload', await redJpeg());
  const committed = await store.commitImage({
    file,
    directory: 'community/images/7',
    prefix: 'image_4'
  });

  expect(committed.storagePath).toMatch(
    new RegExp(`^community/images/7/image_4_${GENERATED}\\.jpg$`)
  );
  expect(committed).toMatchObject({ mimetype: 'image/jpeg', width: 3, height: 2 });
  expect(committed.size).toBeGreaterThan(0);
  expect(Number.isInteger(committed.fileModifiedMs)).toBe(true);
  const stored = path.join(uploadRoot, committed.storagePath);
  expect((await sharp(stored).metadata()).format).toBe('jpeg');
  expect((await fs.stat(stored)).size).toBe(committed.size);
  await expect(fs.access(file.path)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await fs.readdir(uploadRoot)).not.toContain('a.upload');
});

test('never replaces an existing file', async () => {
  const fixedId = '11111111-2222-4333-8444-555555555555';
  const directory = path.join(uploadRoot, 'products', 'cover', '2');
  await fs.mkdir(directory, { recursive: true });
  const existing = path.join(directory, `cover_2_${fixedId}.jpg`);
  await fs.writeFile(existing, 'existing bytes');
  jest.spyOn(crypto, 'randomUUID').mockReturnValue(fixedId);
  const file = await stage('b.upload', await redJpeg());

  await expect(
    store.commitImage({ file, directory: 'products/cover/2', prefix: 'cover_2' })
  ).rejects.toMatchObject({ code: 'EEXIST' });

  expect(await fs.readFile(existing, 'utf8')).toBe('existing bytes');
  expect(await fs.readdir(directory)).toEqual([`cover_2_${fixedId}.jpg`]);
});

test('commits with an exclusive link instead of a copy and leaves no validated file behind', async () => {
  const link = jest.spyOn(fs, 'link');
  const copy = jest.spyOn(fs, 'copyFile');
  const file = await stage('h.upload', await redJpeg());
  const committed = await store.commitImage({ file, directory: 'products/cover/3', prefix: 'cover_3' });

  expect(copy).not.toHaveBeenCalled();
  expect(link).toHaveBeenCalledTimes(1);
  const [source, destination] = link.mock.calls[0];
  expect(source).toMatch(/\.validated-/);
  expect(destination).toBe(path.join(uploadRoot, committed.storagePath));
  const directory = path.join(uploadRoot, 'products/cover/3');
  expect(await fs.readdir(directory)).toEqual([path.basename(committed.storagePath)]);
  expect((await fs.readdir(uploadRoot)).filter((name) => name.includes('validated'))).toEqual([]);
});

test.each(['', 'a/b', '../x', 'a.b', 'a b', 'ก', 'a\\b', 'a\u0000b'])(
  'commitImage rejects the prefix %j',
  async (prefix) => {
    const file = await stage('i.upload', await redJpeg());
    await expect(
      store.commitImage({ file, directory: 'products/cover/3', prefix })
    ).rejects.toThrow('Invalid image file prefix');
    await expect(fs.access(path.join(uploadRoot, 'products'))).rejects.toMatchObject({
      code: 'ENOENT'
    });
  }
);

test('rejects a non-image as INVALID_IMAGE', async () => {
  const file = await stage('c.upload', 'not an image');
  await expect(
    store.commitImage({ file, directory: 'products/cover/2', prefix: 'cover_2' })
  ).rejects.toMatchObject({ code: 'INVALID_IMAGE' });
  await expect(store.prepareImage(file)).rejects.toMatchObject({ code: 'INVALID_IMAGE' });
  await expect(fs.access(path.join(uploadRoot, 'products'))).rejects.toMatchObject({
    code: 'ENOENT'
  });
});

test('prepareImage reports the validated copy, format and dimensions', async () => {
  const file = await stage('d.upload', await redJpeg());
  const prepared = await store.prepareImage(file);
  expect(prepared).toMatchObject({
    format: { extension: 'jpg', mimetype: 'image/jpeg' },
    width: 3,
    height: 2
  });
  expect(prepared.validatedPath).toMatch(/\.jpg$/);
  expect((await fs.stat(prepared.validatedPath)).size).toBe(prepared.size);
});

test('strips EXIF', async () => {
  const withGps = await sharp({ create: { width: 3, height: 2, channels: 3, background: 'red' } })
    .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' } })
    .jpeg()
    .toBuffer();
  expect((await sharp(withGps).metadata()).exif).toBeDefined();
  const file = await stage('e.upload', withGps);

  const committed = await store.commitImage({ file, directory: 'community/images/1', prefix: 'x' });

  const metadata = await sharp(path.join(uploadRoot, committed.storagePath)).metadata();
  expect(metadata.exif).toBeUndefined();
});

test('resolveStoragePath refuses ../', () => {
  expect(store.resolveStoragePath('products/cover/2/a.jpg')).toBe(
    path.join(uploadRoot, 'products/cover/2/a.jpg')
  );
  expect(() => store.resolveStoragePath('../outside.jpg')).toThrow('Invalid image storage path');
  expect(() => store.resolveStoragePath('products/../../outside.jpg')).toThrow(
    'Invalid image storage path'
  );
  expect(() => store.resolveStoragePath('')).toThrow('Invalid image storage path');
});

test('commitImage refuses a directory outside the upload root', async () => {
  const file = await stage('f.upload', await redJpeg());
  await expect(store.commitImage({ file, directory: '../escape', prefix: 'x' })).rejects.toThrow(
    'Invalid image storage path'
  );
});

test('getUploadRoot follows the configured upload directory', () => {
  expect(store.getUploadRoot()).toBe(uploadRoot);
});

test('discardStoredImage and discardUploads tolerate files that are already gone', async () => {
  const file = await stage('g.upload', 'x');
  await store.discardUploads([file, { path: path.join(uploadRoot, 'missing.upload') }]);
  await expect(fs.access(file.path)).rejects.toMatchObject({ code: 'ENOENT' });
  await store.discardStoredImage('widgets/1/none.jpg');
});

describe('discardRetiredImage', () => {
  const id = '11111111-2222-4333-8444-555555555555';

  beforeAll(() => {
    store.registerRetiredPattern('permissive', () => true);
    store.registerRetiredPattern('widgets', (parts, resourceId) => {
      const [, directoryId, filename] = parts;
      return (
        parts.length === 3 &&
        directoryId === String(resourceId) &&
        new RegExp(`^widget_${GENERATED}\\.(jpg|png|gif|webp)$`).test(filename)
      );
    });
  });

  async function place(relativePath, content = 'bytes') {
    const target = path.join(uploadRoot, relativePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
    return target;
  }

  test('only removes registered generated names', async () => {
    const generated = await place(`widgets/5/widget_${id}.jpg`);
    const legacy = await place('widgets/5/widget_5.jpg');
    const other = await place(`widgets/6/widget_${id}.jpg`);

    await expect(
      store.discardRetiredImage({
        resource: 'widgets',
        resourceId: 5,
        relativePath: 'widgets/5/widget_5.jpg'
      })
    ).resolves.toBe(false);
    await expect(
      store.discardRetiredImage({
        resource: 'widgets',
        resourceId: 5,
        relativePath: `widgets/6/widget_${id}.jpg`
      })
    ).resolves.toBe(false);
    await expect(fs.access(legacy)).resolves.toBeUndefined();
    await expect(fs.access(other)).resolves.toBeUndefined();
    await expect(fs.access(generated)).resolves.toBeUndefined();

    await expect(
      store.discardRetiredImage({
        resource: 'widgets',
        resourceId: 5,
        relativePath: `widgets/5/widget_${id}.jpg`
      })
    ).resolves.toBe(true);
    await expect(fs.access(generated)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.access(legacy)).resolves.toBeUndefined();
  });

  test('treats an already-removed registered file as discarded and refuses symlinks', async () => {
    await expect(
      store.discardRetiredImage({
        resource: 'widgets',
        resourceId: 5,
        relativePath: `widgets/5/widget_${id}.jpg`
      })
    ).resolves.toBe(true);
    const real = await place('elsewhere/real.jpg');
    await fs.mkdir(path.join(uploadRoot, 'widgets/5'), { recursive: true });
    await fs.symlink(real, path.join(uploadRoot, `widgets/5/widget_${id}.jpg`));
    await expect(
      store.discardRetiredImage({
        resource: 'widgets',
        resourceId: 5,
        relativePath: `widgets/5/widget_${id}.jpg`
      })
    ).resolves.toBe(false);
    await expect(fs.access(real)).resolves.toBeUndefined();
  });

  test('refuses an unregistered resource and a duplicate registration', async () => {
    await expect(
      store.discardRetiredImage({
        resource: 'unregistered',
        resourceId: 5,
        relativePath: `unregistered/5/widget_${id}.jpg`
      })
    ).rejects.toMatchObject({ code: 'UNREGISTERED_IMAGE_RESOURCE' });
    expect(() => store.registerRetiredPattern('widgets', () => true)).toThrow(/already registered/);
    expect(() => store.registerRetiredPattern('', () => true)).toThrow();
    expect(() => store.registerRetiredPattern('bad/name', () => true)).toThrow();
    expect(() => store.registerRetiredPattern('ok', 'not a function')).toThrow();
  });

  // Every case runs against `permissive`, whose pattern accepts any path, so only the store's own
  // containment checks can refuse them. The victims are real files that a normalized path reaches.
  describe('containment with a pattern that accepts everything', () => {
    const discard = (relativePath) =>
      store.discardRetiredImage({ resource: 'permissive', resourceId: 5, relativePath });

    test('removes an ordinary path under its own folder (control)', async () => {
      const target = await place('permissive/ok/file.jpg');
      await expect(discard('permissive/ok/file.jpg')).resolves.toBe(true);
      await expect(fs.access(target)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    test.each([
      ['an escape through the resource', `permissive/../widgets/5/widget_${id}.jpg`],
      ['a dot-dot segment that stays inside', 'permissive/a/../x.jpg'],
      ['a dot-dot segment that climbs out', `permissive/x/../../widgets/5/widget_${id}.jpg`],
      ['an empty segment', 'permissive//x.jpg'],
      ['a dot segment', 'permissive/./x.jpg'],
      ['a trailing slash', 'permissive/x.jpg/'],
      ['a leading slash', '/permissive/x.jpg'],
      ['a path outside the resource', `widgets/5/widget_${id}.jpg`],
      ['an empty path', ''],
      ['the folder alone', 'permissive']
    ])('refuses %s', async (_name, relativePath) => {
      const victims = [
        await place(`widgets/5/widget_${id}.jpg`),
        await place('permissive/x.jpg'),
        await place('permissive/a/x.jpg')
      ];
      await expect(discard(relativePath)).resolves.toBe(false);
      for (const victim of victims) await expect(fs.access(victim)).resolves.toBeUndefined();
    });
  });
});
