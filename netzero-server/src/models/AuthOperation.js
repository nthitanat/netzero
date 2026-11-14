async function lockAdmission(tx, scope) {
  await tx.execute('INSERT INTO auth_admission (scope) VALUES (?) ON DUPLICATE KEY UPDATE scope=scope', [scope]);
  const [rows] = await tx.execute('SELECT * FROM auth_admission WHERE scope=? FOR UPDATE', [scope]);
  return rows[0];
}

async function lockOperation(tx, id) {
  const [rows] = await tx.execute('SELECT * FROM auth_operations WHERE id=? FOR UPDATE', [id]);
  return rows[0];
}

async function countAttempts(tx, clientId, browser, now) {
  const [[counts]] = await tx.execute(`SELECT COUNT(*) AS total,
    SUM(client_id=?) AS client, SUM(client_id=? AND browser_scope=?) AS browser
    FROM auth_operations WHERE kind='attempt' AND state='waiting' AND expires_at>?`,
  [clientId, clientId, browser, now]);
  return counts;
}

async function countWork(tx, kind, clientId, now) {
  const [[counts]] = await tx.execute(`SELECT COUNT(*) AS total,SUM(client_id=?) AS client
    FROM auth_operations WHERE kind=? AND state IN ('processing','possibly_dispatched','cancelled') AND lease_until>?`,
  [clientId, kind, now]);
  return counts;
}

module.exports = { lockAdmission, lockOperation, countAttempts, countWork };
