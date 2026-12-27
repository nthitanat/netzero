// One LINE account links to one NetZero account (line_account_links). Every call takes the
// caller's transaction or connection; this model never chooses a pool itself.
function connection(tx) {
  if (!tx || typeof tx.execute !== 'function')
    throw new Error('LINE link persistence requires a transaction or connection');
  return tx;
}
function map(row) {
  if (!row) return null;
  return {
    lineUserId: String(row.line_user_id),
    userId: row.user_id,
    isLineOnly: Number(row.is_line_only) === 1,
    credentialGeneration: Number(row.credential_generation),
    linkedAt: Number(row.linked_at),
    displayName: row.display_name ?? null,
    contactLineId: row.contact_line_id ?? null
  };
}
async function findByLineUserId(lineUserId, { tx, lock = false } = {}) {
  const [rows] = await connection(tx).execute(
    'SELECT * FROM line_account_links WHERE line_user_id=?' + (lock ? ' FOR UPDATE' : ''),
    [lineUserId]
  );
  return map(rows[0]);
}
async function findByUserId(userId, { tx, lock = false } = {}) {
  const [rows] = await connection(tx).execute(
    'SELECT * FROM line_account_links WHERE user_id=?' + (lock ? ' FOR UPDATE' : ''),
    [userId]
  );
  return map(rows[0]);
}
async function insert(link, { tx }) {
  const { lineUserId, userId, isLineOnly, credentialGeneration, linkedAt } = link;
  await connection(tx).execute(
    `INSERT INTO line_account_links
    (line_user_id,user_id,is_line_only,credential_generation,linked_at,display_name,contact_line_id)
    VALUES (?,?,?,?,?,?,?)`,
    [
      lineUserId,
      userId,
      isLineOnly ? 1 : 0,
      credentialGeneration,
      linkedAt,
      link.displayName ?? null,
      link.contactLineId ?? null
    ]
  );
}
// Points an existing link at another account. False when no link row was changed. The LINE name
// and typed LINE ID describe the LINE person, so they stay unless a new value is given.
async function repoint(link, { tx }) {
  const { lineUserId, userId, isLineOnly, credentialGeneration, linkedAt } = link;
  const [result] = await connection(tx).execute(
    `UPDATE line_account_links SET user_id=?,is_line_only=?,credential_generation=?,linked_at=?,
    display_name=COALESCE(?,display_name),contact_line_id=COALESCE(?,contact_line_id)
    WHERE line_user_id=?`,
    [
      userId,
      isLineOnly ? 1 : 0,
      credentialGeneration,
      linkedAt,
      link.displayName ?? null,
      link.contactLineId ?? null,
      lineUserId
    ]
  );
  return result.affectedRows === 1;
}
async function updateDisplayName({ lineUserId, displayName }, { tx }) {
  const [result] = await connection(tx).execute(
    'UPDATE line_account_links SET display_name=? WHERE line_user_id=?',
    [displayName, lineUserId]
  );
  return result.affectedRows === 1;
}
async function updateContactLineId({ userId, contactLineId }, { tx }) {
  const [result] = await connection(tx).execute(
    'UPDATE line_account_links SET contact_line_id=? WHERE user_id=?',
    [contactLineId, userId]
  );
  return result.affectedRows === 1;
}
async function remove({ lineUserId }, { tx }) {
  const [result] = await connection(tx).execute(
    'DELETE FROM line_account_links WHERE line_user_id=?',
    [lineUserId]
  );
  return result.affectedRows === 1;
}
async function isLineOnlyUser(userId, { tx } = {}) {
  let rows;
  try {
    [rows] = await connection(tx).execute(
      'SELECT is_line_only FROM line_account_links WHERE user_id=?',
      [userId]
    );
  } catch (error) {
    // Without the table (upgrade not applied yet) no line-only account can exist, so password sign-in stays open.
    if (error?.code === 'ER_NO_SUCH_TABLE' && error?.errno === 1146) return false;
    throw error;
  }
  return Number(rows[0]?.is_line_only) === 1;
}
module.exports = {
  findByLineUserId,
  findByUserId,
  insert,
  repoint,
  updateDisplayName,
  updateContactLineId,
  remove,
  isLineOnlyUser
};
