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

module.exports = { insertIfNew };
