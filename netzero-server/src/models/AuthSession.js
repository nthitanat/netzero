function connection(tx) {
  if (!tx || typeof tx.execute !== 'function')
    throw new Error('Authentication persistence requires a transaction');
  return tx;
}
function map(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    clientId: row.client_id,
    credentialGeneration: row.credential_generation,
    createdAt: Number(row.created_at),
    idleExpiresAt: Number(row.idle_expires_at),
    absoluteExpiresAt: Number(row.absolute_expires_at),
    revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
    generationExceptionHash: row.generation_exception_hash
  };
}
async function insert({ session, tx }) {
  await connection(tx).execute(
    `INSERT INTO auth_sessions
    (id,user_id,client_id,credential_generation,created_at,idle_expires_at,absolute_expires_at)
    VALUES (?,?,?,?,?,?,?)`,
    [
      session.id,
      session.userId,
      session.clientId,
      session.credentialGeneration,
      session.createdAt,
      session.idleExpiresAt,
      session.absoluteExpiresAt
    ]
  );
}
async function findForUpdate({ sessionId, tx }) {
  const [rows] = await connection(tx).execute('SELECT * FROM auth_sessions WHERE id=? FOR UPDATE', [
    sessionId
  ]);
  return map(rows[0]);
}
async function revoke({ sessionId, now, tx }) {
  const [result] = await connection(tx).execute(
    `UPDATE auth_sessions SET revoked_at=?,generation_exception_hash=NULL
    WHERE id=? AND revoked_at IS NULL`,
    [now, sessionId]
  );
  return result.affectedRows === 1;
}
async function advanceIdle({ sessionId, idleExpiresAt, tx }) {
  const [result] = await connection(tx).execute(
    `UPDATE auth_sessions SET idle_expires_at=?,generation_exception_hash=NULL
    WHERE id=? AND revoked_at IS NULL`,
    [idleExpiresAt, sessionId]
  );
  return result.affectedRows === 1;
}
async function revokeForUser({ userId, now, tx }) {
  const [result] = await connection(tx).execute(
    `UPDATE auth_sessions SET revoked_at=?,generation_exception_hash=NULL
    WHERE user_id=? AND revoked_at IS NULL`,
    [now, userId]
  );
  return result.affectedRows;
}
async function revokeForUserClient({ userId, clientId, now, tx }) {
  const [result] = await connection(tx).execute(
    `UPDATE auth_sessions SET revoked_at=?,generation_exception_hash=NULL
    WHERE user_id=? AND client_id=? AND revoked_at IS NULL`,
    [now, userId, clientId]
  );
  return result.affectedRows;
}
// When an unrevoked session of this user and client was created (epoch seconds), or null.
// `lock` reads the latest committed row and holds it until the transaction ends.
async function findCreatedAt({ sessionId, userId, clientId, tx, lock = false }) {
  const [rows] = await connection(tx).execute(
    `SELECT created_at FROM auth_sessions
    WHERE id=? AND user_id=? AND client_id=? AND revoked_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [sessionId, userId, clientId]
  );
  return rows[0] ? Number(rows[0].created_at) : null;
}
module.exports = {
  insert,
  findForUpdate,
  findCreatedAt,
  revoke,
  advanceIdle,
  revokeForUser,
  revokeForUserClient
};
