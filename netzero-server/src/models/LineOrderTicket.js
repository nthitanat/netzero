// Order tickets behind the bot's Reserve buttons (line_order_tickets, design 6.10). `id` is the
// SHA-256 hex of the ticket id; the ticket id itself is never stored. Times are epoch seconds.
// Every call takes the caller's transaction or connection; this model never chooses a pool itself.
function connection(tx) {
  if (!tx || typeof tx.execute !== 'function')
    throw new Error('LINE order ticket persistence requires a transaction or connection');
  return tx;
}
function map(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    lineUserId: String(row.line_user_id),
    productId: row.product_id,
    quantity: Number(row.quantity),
    expiresAt: Number(row.expires_at),
    usedAt: row.used_at === null ? null : Number(row.used_at)
  };
}
async function insert({ id, lineUserId, productId, quantity, expiresAt }, { tx }) {
  await connection(tx).execute(
    `INSERT INTO line_order_tickets (id,line_user_id,product_id,quantity,expires_at)
    VALUES (?,?,?,?,?)`,
    [id, lineUserId, productId, quantity, expiresAt]
  );
}
async function findById(id, { tx, lock = false } = {}) {
  const [rows] = await connection(tx).execute(
    'SELECT * FROM line_order_tickets WHERE id=?' + (lock ? ' FOR UPDATE' : ''),
    [id]
  );
  return map(rows[0]);
}
// False when the ticket was already used (or no longer exists).
async function markUsed({ id, usedAt }, { tx }) {
  const [result] = await connection(tx).execute(
    'UPDATE line_order_tickets SET used_at=? WHERE id=? AND used_at IS NULL',
    [usedAt, id]
  );
  return result.affectedRows === 1;
}
// Retention cleanup (design 6.9): deletes at most `limit` tickets that expired before `cutoff`, oldest first.
// Returns the number of rows removed.
async function deleteExpiredBefore(cutoff, { limit, tx }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
    throw new Error('Cleanup limit must be a small positive integer');
  const [result] = await connection(tx).execute(
    `DELETE FROM line_order_tickets WHERE expires_at<? ORDER BY expires_at LIMIT ${limit}`,
    [cutoff]
  );
  return result.affectedRows;
}

module.exports = { insert, findById, markUsed, deleteExpiredBefore };
