const CLEANUP_LOCK = "CONCAT('netzero-images:', LEFT(SHA2(DATABASE(), 256), 40))";

// The table an image's metadata row lives in, by retirement resource. A path is still in use
// while its resource's table has a row for it.
const IMAGE_TABLES = Object.freeze({
  product: 'product_images',
  community: 'community_images'
});

async function enqueue({ resource, resourceId, relativePath, deleteAfter }, { tx }) {
  await tx.execute(
    'INSERT INTO image_retirements (resource, resource_id, relative_path, delete_after) VALUES (?, ?, ?, ?)',
    [resource, resourceId, relativePath, deleteAfter]
  );
}

async function acquireCleanupLock({ tx }) {
  const [rows] = await tx.query('SELECT GET_LOCK(' + CLEANUP_LOCK + ', 0) AS acquired');
  return rows[0]?.acquired === 1;
}

async function releaseCleanupLock({ tx }) {
  try {
    await tx.query('SELECT RELEASE_LOCK(' + CLEANUP_LOCK + ')');
  } catch (error) {
    tx.destroy();
    throw error;
  }
}

async function listDue({ limit }, { tx }) {
  const [rows] = await tx.execute(
    'SELECT id, resource, resource_id, relative_path FROM image_retirements ' +
      'WHERE needs_review = FALSE AND delete_after <= CURRENT_TIMESTAMP ORDER BY delete_after, id LIMIT ?',
    [String(limit)]
  );
  return rows.map((row) => ({
    retirementId: row.id,
    resource: row.resource,
    resourceId: row.resource_id,
    relativePath: row.relative_path
  }));
}

async function isReferenced({ resource, relativePath }, { tx }) {
  const table = IMAGE_TABLES[resource];
  if (!table) throw new RangeError(`Unknown image retirement resource: ${resource}`);
  const [rows] = await tx.execute(`SELECT 1 FROM ${table} WHERE relative_path = ? LIMIT 1`, [
    relativePath
  ]);
  return rows.length > 0;
}

async function markForReview(retirementId, { tx }) {
  await tx.execute('UPDATE image_retirements SET needs_review = TRUE WHERE id = ?', [retirementId]);
}

async function postpone(retirementId, { tx }) {
  await tx.execute(
    'UPDATE image_retirements SET delete_after = CURRENT_TIMESTAMP + INTERVAL 1 HOUR WHERE id = ?',
    [retirementId]
  );
}

async function deleteById(retirementId, { tx }) {
  await tx.execute('DELETE FROM image_retirements WHERE id = ?', [retirementId]);
}

module.exports = {
  enqueue,
  acquireCleanupLock,
  releaseCleanupLock,
  listDue,
  isReferenced,
  markForReview,
  postpone,
  deleteById
};
