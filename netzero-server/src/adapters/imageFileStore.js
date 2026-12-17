const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const config = require('../config/env');
const { getUploadRoot } = require('../config/uploadRoot');

const IMAGE_FORMATS = Object.freeze({
  jpeg: { extension: 'jpg', mimetype: 'image/jpeg' },
  png: { extension: 'png', mimetype: 'image/png' },
  gif: { extension: 'gif', mimetype: 'image/gif' },
  webp: { extension: 'webp', mimetype: 'image/webp' }
});
const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_IMAGE_FRAMES = 128;
const GENERATED_UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PATH_SEGMENT = /^[A-Za-z0-9_-]+$/;
const retiredPatterns = new Map();

function resolveStoragePath(relativePath) {
  const root = path.resolve(getUploadRoot());
  const absolutePath = path.resolve(root, relativePath);
  if (!absolutePath.startsWith(`${root}${path.sep}`)) throw new Error('Invalid image storage path');
  return absolutePath;
}

function toStoragePath(absolutePath) {
  return path.relative(getUploadRoot(), absolutePath).split(path.sep).join('/');
}

// Validates with Sharp and re-encodes into a sibling file. Sharp drops EXIF and GPS
// metadata on output unless withMetadata() is used, so the stored copy carries none.
async function prepareImage(file) {
  let validatedPath;
  try {
    const metadata = await sharp(file.path, {
      animated: true,
      limitInputPixels: MAX_IMAGE_PIXELS
    }).metadata();
    const format = IMAGE_FORMATS[metadata.format];
    const frames = metadata.pages ?? 1;
    const height = metadata.pageHeight ?? metadata.height;
    const decodedPixels = metadata.width * height * frames;
    if (
      !format ||
      frames > MAX_IMAGE_FRAMES ||
      !Number.isSafeInteger(decodedPixels) ||
      decodedPixels > MAX_IMAGE_PIXELS
    ) {
      throw new Error('Unsupported image format or decoded size');
    }
    validatedPath = `${file.path}.validated-${crypto.randomUUID()}.${format.extension}`;
    await sharp(file.path, { animated: true, limitInputPixels: MAX_IMAGE_PIXELS })
      .toFormat(metadata.format)
      .toFile(validatedPath);
    const stats = await fs.stat(validatedPath);
    if (stats.size > config.upload.maxSize)
      throw new Error('Processed image exceeds upload size limit');
    return {
      validatedPath,
      format,
      size: stats.size,
      width: metadata.width,
      height,
      fileModifiedMs: Math.round(stats.mtimeMs)
    };
  } catch (error) {
    if (validatedPath) await fs.unlink(validatedPath).catch(() => {});
    if (['ENOSPC', 'EACCES', 'EROFS', 'EMFILE'].includes(error.code)) throw error;
    const invalidImage = new Error('Invalid or unsupported image file');
    invalidImage.code = 'INVALID_IMAGE';
    throw invalidImage;
  }
}

const FILE_PREFIX = /^[A-Za-z0-9_]+$/;

// Creates <directory>/<prefix>_<uuid>.<ext> exclusively: an existing path is never replaced.
// The staged upload is removed once the new file exists. The validated copy of `file.path` is
// hard-linked into place, so `file.path` must be on the upload root's filesystem: Multer staging
// (getStagingRoot()) is; any other caller must copy its file into getStagingRoot() first.
async function commitImage({ file, directory, prefix }) {
  if (typeof prefix !== 'string' || !FILE_PREFIX.test(prefix)) {
    throw new Error('Invalid image file prefix');
  }
  const targetDirectory = resolveStoragePath(directory);
  const { validatedPath, format, width, height } = await prepareImage(file);
  try {
    await fs.mkdir(targetDirectory, { recursive: true });
    const destination = path.join(
      targetDirectory,
      `${prefix}_${crypto.randomUUID()}.${format.extension}`
    );
    // The name is built from a checked prefix, so it cannot leave the target directory; check
    // the result anyway, because a file written outside it could not be tracked or removed.
    if (path.dirname(destination) !== targetDirectory) {
      throw new Error('Invalid image storage path');
    }
    // rename() would silently overwrite an existing file. link() fails with EEXIST just as
    // exclusively, and the destination never exists half written: it appears complete, as a
    // second name for the validated file, which sits on the same filesystem (staging is inside
    // the upload root). The validated name is removed once the link exists.
    await fs.link(validatedPath, destination);
    let stats;
    try {
      stats = await fs.stat(destination);
      await fs.unlink(file.path).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
    } catch (error) {
      // The link is ours: this call just created it, so it may be removed.
      await fs.unlink(destination).catch(() => {});
      throw error;
    }
    return {
      storagePath: toStoragePath(destination),
      mimetype: format.mimetype,
      size: stats.size,
      width,
      height,
      fileModifiedMs: Math.round(stats.mtimeMs)
    };
  } finally {
    await fs.unlink(validatedPath).catch(() => {});
  }
}

async function discardStoredImage(relativePath) {
  try {
    await fs.unlink(resolveStoragePath(relativePath));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function discardUploads(files) {
  await Promise.all(
    files.map(async (file) => {
      try {
        await fs.unlink(file.path);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    })
  );
}

// A resource registers once, at module load, what its generated names look like, so retirement
// can only ever remove files this service created. `resource` is the first segment of its paths
// (the folder under the upload root). test(parts, resourceId) receives relativePath.split('/').
function registerRetiredPattern(resource, test) {
  if (typeof resource !== 'string' || !PATH_SEGMENT.test(resource) || typeof test !== 'function') {
    throw new TypeError('A retired image pattern needs a folder name and a test function');
  }
  if (retiredPatterns.has(resource)) {
    throw new Error(`Retired image pattern already registered for ${resource}`);
  }
  retiredPatterns.set(resource, test);
}

function generatedName(prefix, extensions = 'jpg|png|gif|webp') {
  return new RegExp(`^${prefix}_${GENERATED_UUID}\\.(${extensions})$`);
}

// Removes a retired file. Returns false when the path is not one this resource generated (the
// caller keeps the record for review); throws for a resource nothing registered.
async function discardRetiredImage({ resource, resourceId, relativePath }) {
  const matches = retiredPatterns.get(resource);
  if (!matches) {
    throw Object.assign(new Error(`No retired image pattern registered for ${resource}`), {
      code: 'UNREGISTERED_IMAGE_RESOURCE'
    });
  }
  if (typeof relativePath !== 'string') return false;
  const parts = relativePath.split('/');
  // Every segment is a plain name: no empty, `.` or `..` segment, so the path cannot leave
  // <root>/<resource>/ however the pattern is written.
  if (
    parts.length < 2 ||
    parts[0] !== resource ||
    !parts.every((part) => part !== '' && part !== '.' && part !== '..') ||
    !matches(parts, resourceId)
  ) {
    return false;
  }

  const root = await fs.realpath(getUploadRoot());
  const filePath = path.join(root, relativePath);
  if (!filePath.startsWith(path.join(root, resource) + path.sep)) return false;
  try {
    if ((await fs.realpath(path.dirname(filePath))) !== path.dirname(filePath)) return false;
    const stats = await fs.lstat(filePath);
    if (!stats.isFile()) return false;
    await fs.unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return true;
}

module.exports = {
  IMAGE_FORMATS,
  getUploadRoot,
  resolveStoragePath,
  prepareImage,
  commitImage,
  discardStoredImage,
  discardUploads,
  registerRetiredPattern,
  generatedName,
  discardRetiredImage
};
