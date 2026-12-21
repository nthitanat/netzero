function connection(tx) {
  if (!tx || typeof tx.execute !== 'function')
    throw new Error('Provider health persistence requires a transaction');
  return tx;
}
function parseFailures(value) {
  return typeof value === 'string' ? JSON.parse(value) : value;
}
function map(row) {
  if (!row) return null;
  return {
    provider: String(row.provider),
    failures: parseFailures(row.failures).map(Number),
    openUntil: Number(row.open_until),
    probeUntil: Number(row.probe_until),
    probe: row.probe === null ? null : String(row.probe),
    epoch: Number(row.epoch)
  };
}
async function lockRow({ provider, tx }) {
  const database = connection(tx);
  await database.execute(
    `INSERT INTO asem_provider_health (provider,failures) VALUES (?,JSON_ARRAY())
    ON DUPLICATE KEY UPDATE provider=provider`,
    [provider]
  );
  const [rows] = await database.execute(
    'SELECT * FROM asem_provider_health WHERE provider=? FOR UPDATE',
    [provider]
  );
  return map(rows[0]);
}
async function setProbe({ provider, probe, probeUntil, tx }) {
  const [result] = await connection(tx).execute(
    'UPDATE asem_provider_health SET probe=?,probe_until=? WHERE provider=?',
    [probe, probeUntil, provider]
  );
  return result.affectedRows === 1;
}
async function resetAfterProbe({ provider, openUntil, tx }) {
  const [result] = await connection(tx).execute(
    `UPDATE asem_provider_health SET failures=JSON_ARRAY(),open_until=?,probe=NULL,
    probe_until=0,epoch=epoch+1 WHERE provider=?`,
    [openUntil, provider]
  );
  return result.affectedRows === 1;
}
async function openCircuit({ provider, openUntil, tx }) {
  const [result] = await connection(tx).execute(
    'UPDATE asem_provider_health SET failures=JSON_ARRAY(),open_until=?,epoch=epoch+1 WHERE provider=?',
    [openUntil, provider]
  );
  return result.affectedRows === 1;
}
async function saveFailures({ provider, failures, tx }) {
  const [result] = await connection(tx).execute(
    'UPDATE asem_provider_health SET failures=? WHERE provider=?',
    [JSON.stringify(failures), provider]
  );
  return result.affectedRows === 1;
}
module.exports = { lockRow, setProbe, resetAfterProbe, openCircuit, saveFailures };
