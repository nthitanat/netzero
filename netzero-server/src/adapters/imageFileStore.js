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

// Creates <directory>/<prefix>_<uuid>.<ext> exclusively: an existing path is never replaced.
// The staged upload is removed once the new file exists.
async function commitImage({ file, directory, prefix }) {
  const targetDirectory = resolveStoragePath(directory);
  const { validatedPath, format, width, height } = await prepareImage(file);
  try {
    await fs.mkdir(targetDirectory, { recursive: true });
    const destination = path.join(
      targetDirectory,
      `${prefix}_${crypto.randomUUID()}.${format.extension}`
    );
    // rename() would silently overwrite an existing file; COPYFILE_EXCL fails with EEXIST.
    await fs.copyFile(validatedPath, destination, fs.constants.COPYFILE_EXCL);
    let stats;
    try {
      stats = await fs.stat(destination);
      await fs.unlink(file.path).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
    } catch (error) {
      // The copy is ours: this call just created it, so it may be removed.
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

// A resource registers what its generated names look like, so retirement can only ever
// remove files this service created. test(parts, resourceId) receives relativePath.split('/').
function registerRetiredPattern(resource, test) {
  retiredPatterns.set(resource, test);
}

function generatedName(prefix, extensions = 'jpg|png|gif|webp') {
  return new RegExp(`^${prefix}_${GENERATED_UUID}\\.(${extensions})$`);
}

async function discardRetiredImage({ resource, resourceId, relativePath }) {
  const matches = retiredPatterns.get(resource);
  const parts = relativePath.split('/');
  if (!matches || parts[0] !== resource || !matches(parts, resourceId)) return false;

  const root = await fs.realpath(getUploadRoot());
  const filePath = path.join(root, relativePath);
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
