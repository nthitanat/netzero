const config = require('../config/env');
const { withDatabaseRead } = require('../config/database');
const ImageRetirement = require('../models/ImageRetirement');
const { discardRetiredImage } = require('../adapters/imageFileStore');
// Loaded for their side effect: each resource adapter registers, once, the generated names this
// service may remove. A resource listed in STORAGE_RESOURCES must have its adapter loaded here.
require('../adapters/productImageStorage');
require('../adapters/communityImageStorage');

const IMAGE_RETIREMENT_GRACE_MS = 24 * 60 * 60 * 1000;
// The retirement table's resource name, mapped to the first path segment and registration name the
// file store uses for that resource's files.
const STORAGE_RESOURCES = Object.freeze({
  product: 'products',
  community: 'communities'
});

// Queues an image file for delayed removal, on the caller's write transaction. The grace period
// outlasts the image cache, so a client holding an old URL still gets the file.
async function recordImageRetirement({ resource, resourceId, relativePath }, { tx }) {
  const deleteAfter = new Date(
    Date.now() + Math.max(IMAGE_RETIREMENT_GRACE_MS, config.cache.imageMaxAgeSeconds * 1000)
  );
  await ImageRetirement.enqueue({ resource, resourceId, relativePath, deleteAfter }, { tx });
}

async function cleanup({ limit = 100, dryRun = true } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new RangeError('Cleanup limit must be an integer between 1 and 500');
  }
  return withDatabaseRead(async (tx) => {
    const context = { tx };
    const summary = { examined: 0, removed: 0, deferred: 0, needsReview: 0, locked: false };
    if (!(await ImageRetirement.acquireCleanupLock(context))) {
      return { ...summary, locked: true };
    }
    let primaryError;
    try {
      const due = await ImageRetirement.listDue({ limit }, context);
      summary.examined = due.length;
      if (dryRun) return summary;

      for (const retirement of due) {
        const { retirementId, resource, resourceId, relativePath } = retirement;
        const isReferenced = await ImageRetirement.isReferenced(
          { resource, relativePath },
          context
        );
        let canDiscard;
        if (!isReferenced) {
          try {
            canDiscard = await discardRetiredImage({
              resource: STORAGE_RESOURCES[resource],
              resourceId,
              relativePath
            });
          } catch (error) {
            // A resource nothing registered is a deployment fault, not a transient one.
            if (error.code === 'UNREGISTERED_IMAGE_RESOURCE') throw error;
            await ImageRetirement.postpone(retirementId, context);
            summary.deferred += 1;
            continue;
          }
        }
        if (canDiscard) {
          await ImageRetirement.deleteById(retirementId, context);
          summary.removed += 1;
        } else {
          await ImageRetirement.markForReview(retirementId, context);
          summary.needsReview += 1;
        }
      }
      return summary;
    } catch (error) {
      primaryError = error;
      throw error;
    } finally {
      try {
        await ImageRetirement.releaseCleanupLock(context);
      } catch (error) {
        if (!primaryError) throw error;
        console.error('Image retirement lock cleanup failed', {
          code: error.code || 'DATABASE_ERROR'
        });
      }
    }
  });
}

module.exports = { cleanup, recordImageRetirement };
