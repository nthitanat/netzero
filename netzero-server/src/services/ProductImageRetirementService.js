const { withDatabaseRead } = require('../config/database');
const ProductImageRetirement = require('../models/ProductImageRetirement');
const { discardRetiredImage } = require('../adapters/productImageStorage');

async function cleanup({ limit = 100, dryRun = true } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new RangeError('Cleanup limit must be an integer between 1 and 500');
  }
  return withDatabaseRead(async (tx) => {
    const context = { tx };
    const summary = { examined: 0, removed: 0, deferred: 0, needsReview: 0, locked: false };
    if (!(await ProductImageRetirement.acquireCleanupLock(context))) {
      return { ...summary, locked: true };
    }
    let primaryError;
    try {
      const due = await ProductImageRetirement.listDue({ limit }, context);
      summary.examined = due.length;
      if (dryRun) return summary;

      for (const retirement of due) {
        const { retirementId, relativePath } = retirement;
        const isReferenced = await ProductImageRetirement.isReferenced(relativePath, context);
        let canDiscard;
        if (!isReferenced) {
          try {
            canDiscard = await discardRetiredImage(retirement);
          } catch {
            await ProductImageRetirement.postpone(retirementId, context);
            summary.deferred += 1;
            continue;
          }
        }
        if (canDiscard) {
          await ProductImageRetirement.deleteById(retirementId, context);
          summary.removed += 1;
        } else {
          await ProductImageRetirement.markForReview(retirementId, context);
          summary.needsReview += 1;
        }
      }
      return summary;
    } catch (error) {
      primaryError = error;
      throw error;
    } finally {
      try {
        await ProductImageRetirement.releaseCleanupLock(context);
      } catch (error) {
        if (!primaryError) throw error;
        console.error('Image retirement lock cleanup failed', {
          code: error.code || 'DATABASE_ERROR'
        });
      }
    }
  });
}

module.exports = { cleanup };
