// Connect records for undo (line_link_changes, design 6.13). `id` is the SHA-256 hex of the undo
// id; the undo id itself is never stored. Every call takes the caller's transaction or connection.
function connection(tx) {
  if (!tx || typeof tx.execute !== 'function')
    throw new Error('LINE link change persistence requires a transaction or connection');
  return tx;
}
function ids(value) {
  const list = typeof value === 'string' ? JSON.parse(value) : value;
  return Array.isArray(list) ? list.map(Number) : [];
}
function names(value) {
  const list = typeof value === 'string' ? JSON.parse(value) : value;
  return Array.isArray(list) ? list.map(String) : [];
}
function map(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    lineUserId: String(row.line_user_id),
    fromUserId: row.from_user_id === null ? null : row.from_user_id,
    toUserId: row.to_user_id,
    movedReservationIds: ids(row.moved_reservation_ids),
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
    undoneAt: row.undone_at === null ? null : Number(row.undone_at),
    copiedContactFields: names(row.copied_contact_fields)
  };
}
async function insert(
  {
    id,
    lineUserId,
    fromUserId,
    toUserId,
    movedReservationIds,
    createdAt,
    expiresAt,
    copiedContactFields = []
  },
  { tx }
) {
  await connection(tx).execute(
    `INSERT INTO line_link_changes
    (id,line_user_id,from_user_id,to_user_id,moved_reservation_ids,created_at,expires_at,copied_contact_fields)
    VALUES (?,?,?,?,?,?,?,?)`,
    [
      id,
      lineUserId,
      fromUserId,
      toUserId,
      JSON.stringify(movedReservationIds),
      createdAt,
      expiresAt,
      JSON.stringify(copiedContactFields)
    ]
  );
}
async function findById(id, { tx, lock = false } = {}) {
  const [rows] = await connection(tx).execute(
    'SELECT * FROM line_link_changes WHERE id=?' + (lock ? ' FOR UPDATE' : ''),
    [id]
  );
  return map(rows[0]);
}
// The LINE id's most recent connect record, whatever its state.
async function findNewestByLineUserId(lineUserId, { tx, lock = false } = {}) {
  const [rows] = await connection(tx).execute(
    `SELECT * FROM line_link_changes WHERE line_user_id=?
    ORDER BY created_at DESC, id DESC LIMIT 1` + (lock ? ' FOR UPDATE' : ''),
    [lineUserId]
  );
  return map(rows[0]);
}
// False when the record was already undone.
async function markUndone({ id, undoneAt }, { tx }) {
  const [result] = await connection(tx).execute(
    'UPDATE line_link_changes SET undone_at=? WHERE id=? AND undone_at IS NULL',
    [undoneAt, id]
  );
  return result.affectedRows === 1;
}
// Retention cleanup (design 6.9): deletes at most `limit` connect records created before `cutoff`, oldest first.
// Returns the number of rows removed.
async function deleteCreatedBefore(cutoff, { limit, tx }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
    throw new Error('Cleanup limit must be a small positive integer');
  const [result] = await connection(tx).execute(
    `DELETE FROM line_link_changes WHERE created_at<? ORDER BY created_at LIMIT ${limit}`,
    [cutoff]
  );
  return result.affectedRows;
}

module.exports = { insert, findById, findNewestByLineUserId, markUndone, deleteCreatedBefore };
