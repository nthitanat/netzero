const config = require('../config/env');
const CommunityImage = require('../models/CommunityImage');
const { recordImageRetirement } = require('./ImageRetirementService');

// Queues an image file for delayed removal when retirement is on. Call on the write transaction
// that stops pointing at the file, so the queue and the row change commit or roll back together.
async function retireImageFile({ communityId, relativePath }, { tx }) {
  if (!config.communityImages.retirementEnabled) return;
  await recordImageRetirement(
    { resource: 'community', resourceId: communityId, relativePath },
    { tx }
  );
}

// Deletes an image row that nothing references any more, and retires its file. Call after the
// owner (member, timeline item or video) stops pointing at it: the foreign key refuses
// otherwise. Only a row of the given role is removed; any other row is left alone. Image rows are
// locked after the profile row and the owner's row, never before (the lock order).
async function removeImageRow({ communityId, imageId, role }, { tx }) {
  if (!imageId) return null;
  const image = await CommunityImage.findById({ communityId, imageId }, { tx, lock: 'update' });
  if (!image || image.role !== role) return null;
  await CommunityImage.deleteById({ communityId, imageId }, { tx });
  await retireImageFile({ communityId, relativePath: image.relativePath }, { tx });
  return image;
}

// The row columns of a committed file (from the image store), recorded as uploaded by `uploadedBy`.
function fileColumns(file, uploadedBy) {
  return {
    relativePath: file.storagePath,
    mimetype: file.mimetype,
    size: file.size,
    width: file.width,
    height: file.height,
    uploadedBy
  };
}

// Stores one committed file as the image of a fixed place: a cover, a timeline image, a video
// thumbnail or a member photo. `current` is that place's image row, read FOR UPDATE by the caller
// (or null). An existing row keeps its id and gets the new file with a higher version; its old file
// is retired in the same transaction. Otherwise a row of `role` is inserted, and the caller points
// the owner at it. Returns the stored row, read in the transaction, so the version in the response
// is the committed one.
async function putImage({ communityId, role, current, file, uploadedBy }, { tx }) {
  let imageId;
  if (current) {
    imageId = current.imageId;
    await CommunityImage.replaceFile(
      { communityId, imageId, ...fileColumns(file, uploadedBy) },
      { tx }
    );
    await retireImageFile({ communityId, relativePath: current.relativePath }, { tx });
  } else {
    imageId = await CommunityImage.insert(
      { communityId, role, ...fileColumns(file, uploadedBy) },
      { tx }
    );
  }
  return CommunityImage.findById({ communityId, imageId }, { tx });
}

module.exports = { retireImageFile, removeImageRow, fileColumns, putImage };
