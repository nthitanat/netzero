const fs = require('fs/promises');
const path = require('path');
const sharp = require('sharp');
const imageFileStore = require('./imageFileStore');

const IMAGE_KINDS = Object.freeze({
  thumbnail: { directory: 'thumbnail', prefix: 'thumbnail' },
  cover: { directory: 'cover', prefix: 'cover' },
  images: { directory: 'images', prefix: 'image' }
});
const { IMAGE_FORMATS } = imageFileStore;
const IMAGE_FILE_PATTERN = /^image_(\d+)\.(jpg|png|gif|webp)$/;

const { getUploadRoot, resolveStoragePath, discardStoredImage, discardUploads } = imageFileStore;

function imageDirectory(productId, imageKind) {
  return path.join(
    getUploadRoot(),
    'products',
    IMAGE_KINDS[imageKind].directory,
    String(productId)
  );
}

function imagePath({ productId, imageKind, imageId, extension }) {
  const kind = IMAGE_KINDS[imageKind];
  if (!kind) return null;
  const filename =
    imageKind === 'images'
      ? `image_${imageId}.${extension}`
      : `${kind.prefix}_${productId}.${extension}`;
  return path.join(imageDirectory(productId, imageKind), filename);
}

async function findImage({ productId, imageKind, imageId }) {
  if (!IMAGE_KINDS[imageKind]) return null;
  const directory = imageDirectory(productId, imageKind);
  const prefix =
    imageKind === 'images' ? `image_${imageId}.` : `${IMAGE_KINDS[imageKind].prefix}_${productId}.`;
  let filenames;
  try {
    filenames = await fs.readdir(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const candidates = filenames.filter(
    (filename) =>
      filename.startsWith(prefix) &&
      Object.values(IMAGE_FORMATS).some((format) => filename === `${prefix}${format.extension}`)
  );
  if (!candidates.length) return null;
  const files = await Promise.all(
    candidates.map(async (filename) => ({
      filename,
      stats: await fs.stat(path.join(directory, filename))
    }))
  );
  files.sort((left, right) => right.stats.mtimeMs - left.stats.mtimeMs);
  const filename = files[0].filename;
  const filePath = path.join(directory, filename);
  try {
    // Old uploads may have JPEG bytes in a .png file. Detect their real type on read.
    const metadata = await sharp(filePath).metadata();
    const format = IMAGE_FORMATS[metadata.format];
    return format ? { filePath, mimetype: format.mimetype } : null;
  } catch {
    return null;
  }
}

async function listImages(productId) {
  const directory = imageDirectory(productId, 'images');
  let filenames;
  try {
    filenames = await fs.readdir(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const images = await Promise.all(
    filenames
      .filter((filename) => IMAGE_FILE_PATTERN.test(filename))
      .map(async (filename) => {
        const imageId = Number(filename.match(IMAGE_FILE_PATTERN)[1]);
        const stats = await fs.stat(path.join(directory, filename));
        return { imageId, filename, size: stats.size, exists: true, lastModified: stats.mtime };
      })
  );
  const byId = new Map();
  for (const image of images) {
    if (!byId.has(image.imageId) || image.lastModified > byId.get(image.imageId).lastModified) {
      byId.set(image.imageId, image);
    }
  }
  return [...byId.values()].sort((left, right) => left.imageId - right.imageId);
}

function productImagePrefix({ productId, imageKind, imageId }) {
  return imageKind === 'images'
    ? `image_${imageId}`
    : `${IMAGE_KINDS[imageKind].prefix}_${productId}`;
}

async function commitUpload({ file, productId, imageKind, imageId }) {
  const committed = await imageFileStore.commitImage({
    file,
    directory: ['products', IMAGE_KINDS[imageKind].directory, String(productId)].join('/'),
    prefix: productImagePrefix({ productId, imageKind, imageId })
  });
  return {
    filename: path.posix.basename(committed.storagePath),
    relativePath: `files/${committed.storagePath}`,
    storagePath: committed.storagePath,
    size: committed.size,
    fileModifiedMs: committed.fileModifiedMs,
    mimetype: committed.mimetype,
    ...(imageId !== undefined && { index: imageId })
  };
}

imageFileStore.registerRetiredPattern('products', (parts, productId) => {
  const [, kind, directoryId, filename] = parts;
  if (parts.length !== 4 || !Object.hasOwn(IMAGE_KINDS, kind) || directoryId !== String(productId))
    return false;
  const prefix = kind === 'images' ? 'image_[1-9][0-9]*' : `${kind}_${directoryId}`;
  return imageFileStore.generatedName(prefix).test(filename);
});

// Kept for the retirement service until it moves to the shared store.
function discardRetiredImage({ productId, relativePath }) {
  return imageFileStore.discardRetiredImage({
    resource: 'products',
    resourceId: productId,
    relativePath
  });
}

module.exports = {
  findImage,
  listImages,
  commitUpload,
  discardUploads,
  discardStoredImage,
  discardRetiredImage,
  resolveStoragePath,
  getUploadRoot
};
