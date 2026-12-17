const imageFileStore = require('./imageFileStore');

// Image roles (community_images.role) and the folder and file prefix each one uses.
const ROLES = Object.freeze(['cover', 'gallery', 'timeline', 'person', 'video_thumbnail']);

function assertRole(role) {
  if (!ROLES.includes(role)) throw new Error('Unknown community image role');
}

// communities/<communityId>/<role>/<role>_<uuid>.<ext>, created exclusively by the file store.
async function commitUpload({ file, communityId, role }) {
  assertRole(role);
  const committed = await imageFileStore.commitImage({
    file,
    directory: ['communities', String(communityId), role].join('/'),
    prefix: role
  });
  return {
    filename: committed.storagePath.split('/').at(-1),
    storagePath: committed.storagePath,
    mimetype: committed.mimetype,
    size: committed.size,
    width: committed.width,
    height: committed.height,
    fileModifiedMs: committed.fileModifiedMs
  };
}

// Registered once, at module load: a retired file is removed only when it is a generated name
// directly under communities/<its community>/<its role>/.
imageFileStore.registerRetiredPattern('communities', (parts, communityId) => {
  const [, directoryId, role, filename] = parts;
  return (
    parts.length === 4 &&
    directoryId === String(communityId) &&
    ROLES.includes(role) &&
    imageFileStore.generatedName(role).test(filename)
  );
});

module.exports = {
  ROLES,
  commitUpload,
  resolveStoragePath: imageFileStore.resolveStoragePath,
  discardStoredImage: imageFileStore.discardStoredImage,
  discardUploads: imageFileStore.discardUploads
};
