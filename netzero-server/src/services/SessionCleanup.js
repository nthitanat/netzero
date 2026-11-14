async function cleanupLocalSessions(pool, now = Math.floor(Date.now() / 1000)) {
  const connection = await pool.getConnection();
  const lock = "CONCAT('auth-cleanup:', LEFT(SHA2(DATABASE(),256),32))";
  let owned = false;
  let destroyed = false;
  try {
    const [[admission]] = await connection.query('SELECT GET_LOCK(' + lock + ',0) AS granted');
    owned = admission.granted === 1;
    if (!owned) return 0;
    const queries = [
      ['DELETE FROM refresh_tokens WHERE expires_at<? ORDER BY expires_at LIMIT 100', now - 30],
      [`DELETE FROM auth_sessions WHERE idle_expires_at<=?
        AND NOT EXISTS (SELECT 1 FROM refresh_tokens WHERE session_id=auth_sessions.id)
        ORDER BY idle_expires_at LIMIT 100`, now]
    ];
    let removed = 0;
    for (let batch = 0; batch < 10 && queries.length; batch += 1) {
      const [sql, cutoff] = queries.shift();
      const [result] = await connection.execute(sql, [cutoff]);
      removed += result.affectedRows;
      if (result.affectedRows === 100) queries.push([sql, cutoff]);
    }
    return removed;
  } finally {
    try {
      if (owned) await connection.query('SELECT RELEASE_LOCK(' + lock + ')');
    } catch {
      connection.destroy();
      destroyed = true;
    } finally {
      if (!destroyed) connection.release();
    }
  }
}
module.exports = { cleanupLocalSessions };
