// Conversation turns for the assistant's short history (assistant_conversations, design 7.3).
// Times are epoch seconds. Every call takes the caller's transaction or connection; this model
// never chooses a pool itself.
const MAX_LIMIT = 50;

function connection(tx) {
  if (!tx || typeof tx.execute !== 'function')
    throw new Error('Assistant conversation persistence requires a transaction or connection');
  return tx;
}

async function insertTurns(turns, { tx }) {
  if (!Array.isArray(turns) || turns.length === 0) return;
  const values = turns.map(() => '(?,?,?,?)').join(',');
  await connection(tx).execute(
    `INSERT INTO assistant_conversations (conversation_key,role,content,created_at) VALUES ${values}`,
    turns.flatMap((turn) => [turn.conversationKey, turn.role, turn.content, turn.createdAt])
  );
}

// The newest `limit` turns created at or after `since`, oldest first.
async function listRecent(conversationKey, { since, limit }, { tx }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT)
    throw new Error('Conversation history limit must be a small positive integer');
  const [rows] = await connection(tx).execute(
    `SELECT role, content, created_at FROM assistant_conversations
    WHERE conversation_key=? AND created_at>=? ORDER BY created_at DESC, id DESC LIMIT ${limit}`,
    [conversationKey, since]
  );
  return rows
    .map((row) => ({
      role: String(row.role),
      content: String(row.content),
      createdAt: Number(row.created_at)
    }))
    .reverse();
}

// Retention cleanup (design 6.9): deletes at most `limit` turns created before `cutoff`, oldest first.
// Returns the number of rows removed.
async function deleteCreatedBefore(cutoff, { limit, tx }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
    throw new Error('Cleanup limit must be a small positive integer');
  const [result] = await connection(tx).execute(
    `DELETE FROM assistant_conversations WHERE created_at<? ORDER BY created_at LIMIT ${limit}`,
    [cutoff]
  );
  return result.affectedRows;
}

module.exports = { insertTurns, listRecent, deleteCreatedBefore };
