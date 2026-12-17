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

module.exports = { retireImageFile, removeImageRow };
