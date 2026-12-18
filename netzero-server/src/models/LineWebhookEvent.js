// Webhook event ids already handled (line_webhook_events, design 7.3), so a LINE redelivery runs
// once. Times are epoch seconds. Every call takes the caller's transaction or connection; this
// model never chooses a pool itself (the assistant's own pool, design 6.11).
function connection(tx) {
  if (!tx || typeof tx.execute !== 'function')
    throw new Error('LINE webhook event persistence requires a transaction or connection');
  return tx;
}

// True when this call recorded the id; false when it was already recorded (a duplicate).
async function insertIfNew(eventId, { tx, receivedAt }) {
  try {
    await connection(tx).execute(
      'INSERT INTO line_webhook_events (event_id,received_at) VALUES (?,?)',
      [eventId, receivedAt]
    );
    return true;
  } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY') return false;
    throw error;
  }
}

// Retention cleanup (design 6.9): deletes at most `limit` ids received before `cutoff`, oldest first.
// Returns the number of rows removed.
async function deleteReceivedBefore(cutoff, { limit, tx }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
    throw new Error('Cleanup limit must be a small positive integer');
  const [result] = await connection(tx).execute(
    `DELETE FROM line_webhook_events WHERE received_at<? ORDER BY received_at LIMIT ${limit}`,
    [cutoff]
  );
  return result.affectedRows;
}

module.exports = { insertIfNew, deleteReceivedBefore };
