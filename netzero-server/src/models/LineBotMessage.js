// Ids of messages the bot sent (line_bot_messages, design 7.3), so a LINE Reply to one of them
// counts as addressed to the bot. Times are epoch seconds. Every call takes the caller's
// transaction or connection; this model never chooses a pool itself.
const MAX_IDS = 20;

function connection(tx) {
  if (!tx || typeof tx.execute !== 'function')
    throw new Error('LINE bot message persistence requires a transaction or connection');
  return tx;
}

function idList(messageIds) {
  if (!Array.isArray(messageIds) || messageIds.length > MAX_IDS)
    throw new Error('LINE bot message ids must be a short list');
  return messageIds.map(String);
}

async function insertMany({ messageIds, conversationKey, sentAt }, { tx }) {
  const ids = idList(messageIds);
  if (!ids.length) return;
  const values = ids.map(() => '(?,?,?)').join(',');
  await connection(tx).execute(
    `INSERT INTO line_bot_messages (message_id,conversation_key,sent_at) VALUES ${values}
    ON DUPLICATE KEY UPDATE message_id=message_id`,
    ids.flatMap((id) => [id, conversationKey, sentAt])
  );
}

// The subset of the given ids that are stored bot messages.
async function findExisting(messageIds, { tx }) {
  const ids = idList(messageIds);
  if (!ids.length) return new Set();
  const [rows] = await connection(tx).execute(
    `SELECT message_id FROM line_bot_messages WHERE message_id IN (${ids.map(() => '?').join(',')})`,
    ids
  );
  return new Set(rows.map((row) => String(row.message_id)));
}

// Retention cleanup (design 6.9): deletes at most `limit` bot message ids sent before `cutoff`, oldest first.
// Returns the number of rows removed.
async function deleteSentBefore(cutoff, { limit, tx }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
    throw new Error('Cleanup limit must be a small positive integer');
  const [result] = await connection(tx).execute(
    `DELETE FROM line_bot_messages WHERE sent_at<? ORDER BY sent_at LIMIT ${limit}`,
    [cutoff]
  );
  return result.affectedRows;
}

module.exports = { insertMany, findExisting, deleteSentBefore };
