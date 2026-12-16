function requireTransaction(tx) {
  if (!tx || typeof tx.execute !== 'function') {
    throw new Error('Glocal listing writes require a transaction');
  }
}

async function unpublishByProductId(productId, { tx } = {}) {
  requireTransaction(tx);
  await tx.execute('UPDATE product_glocal_listings SET is_published = 0 WHERE product_id = ?', [
    productId
  ]);
}

module.exports = { unpublishByProductId };
