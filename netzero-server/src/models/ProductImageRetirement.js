const CLEANUP_LOCK = "CONCAT('netzero-images:', LEFT(SHA2(DATABASE(), 256), 40))";

async function enqueue({ productId, relativePath, deleteAfter }, { tx }) {
  await tx.execute(
    'INSERT INTO product_image_retirements (product_id, relative_path, delete_after) VALUES (?, ?, ?)',
    [productId, relativePath, deleteAfter]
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
    'SELECT id, product_id, relative_path FROM product_image_retirements ' +
      'WHERE needs_review = FALSE AND delete_after <= CURRENT_TIMESTAMP ORDER BY delete_after, id LIMIT ?',
    [String(limit)]
  );
  return rows.map((row) => ({
    retirementId: row.id,
    productId: row.product_id,
    relativePath: row.relative_path
  }));
}

async function isReferenced(relativePath, { tx }) {
  const [rows] = await tx.execute('SELECT 1 FROM product_images WHERE relative_path = ? LIMIT 1', [
    relativePath
  ]);
  return rows.length > 0;
}

async function markForReview(retirementId, { tx }) {
  await tx.execute('UPDATE product_image_retirements SET needs_review = TRUE WHERE id = ?', [
    retirementId
  ]);
}

async function postpone(retirementId, { tx }) {
  await tx.execute(
    'UPDATE product_image_retirements SET delete_after = CURRENT_TIMESTAMP + INTERVAL 1 HOUR WHERE id = ?',
    [retirementId]
  );
}

async function deleteById(retirementId, { tx }) {
  await tx.execute('DELETE FROM product_image_retirements WHERE id = ?', [retirementId]);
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
