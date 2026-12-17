const imageFileStore = require('./imageFileStore');

// Image roles (course_images.role) and the folder and file prefix each one uses.
const ROLES = Object.freeze(['thumbnail', 'banner', 'video_thumbnail']);

function assertRole(role) {
  if (!ROLES.includes(role)) throw new Error('Unknown course image role');
}

// courses/<courseId>/<role>/<role>_<uuid>.<ext>, created exclusively by the file store.
async function commitUpload({ file, courseId, role }) {
  assertRole(role);
  const committed = await imageFileStore.commitImage({
    file,
    directory: ['courses', String(courseId), role].join('/'),
    prefix: role
  });
  return {
    storagePath: committed.storagePath,
    mimetype: committed.mimetype,
    size: committed.size,
    width: committed.width,
    height: committed.height
  };
}

// Registered once, at module load: a retired file is removed only when it is a generated name
// directly under courses/<its course>/<its role>/.
imageFileStore.registerRetiredPattern('courses', (parts, courseId) => {
  const [, directoryId, role, filename] = parts;
  return (
    parts.length === 4 &&
    directoryId === String(courseId) &&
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
