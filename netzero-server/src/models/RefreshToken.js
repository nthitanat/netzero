function connection(tx) {
  if (!tx || typeof tx.execute !== 'function') throw new Error('Authentication persistence requires a transaction');
  return tx;
}
async function insert({ token, tx }) {
  await connection(tx).execute(`INSERT INTO refresh_tokens
    (token_hash,jti,session_id,credential_generation,issued_at,expires_at) VALUES (?,?,?,?,?,?)`,
  [token.hash, token.jti, token.sessionId, token.credentialGeneration, token.issuedAt, token.expiresAt]);
}
async function findForUpdate({ tokenHash, tx }) {
  const [rows] = await connection(tx).execute('SELECT * FROM refresh_tokens WHERE token_hash=? FOR UPDATE', [tokenHash]);
  const row = rows[0];
  return row ? { hash: row.token_hash, jti: row.jti, sessionId: row.session_id,
    credentialGeneration: row.credential_generation, issuedAt: Number(row.issued_at), expiresAt: Number(row.expires_at),
    consumedAt: row.consumed_at === null ? null : Number(row.consumed_at), successorHash: row.successor_hash } : null;
}
async function consume({ tokenHash, successorHash, now, tx }) {
  const [result] = await connection(tx).execute(`UPDATE refresh_tokens SET consumed_at=?,successor_hash=?
    WHERE token_hash=? AND consumed_at IS NULL`, [now, successorHash, tokenHash]);
  return result.affectedRows === 1;
}
module.exports = { insert, findForUpdate, consume };
