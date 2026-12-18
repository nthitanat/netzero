// The LINE message sent after a successful connect (design 6.13): one push with the Undo
// button, through the line-messaging breaker. It receives the raw LINE id and the undo id, so it
// logs only an error code and the keyed hash; a failure is swallowed, never failing the connect.
const { buildUndoNotice } = require('../utils/lineFlexMessages');
const { safeCode } = require('./LineEventRunner');

const USER_ID = /^U[0-9a-f]{32}$/;

function createLineConnectNotifier({ messaging, breaker, liffAppUrl, log, recordSafely, hashId }) {
  const userHash = (lineUserId) => {
    try {
      return hashId(lineUserId);
    } catch {
      return 'unavailable';
    }
  };

  async function connected(notice) {
    const { lineUserId, undoId, maskedAccount } = notice || {};
    const user = typeof lineUserId === 'string' && USER_ID.test(lineUserId) ? lineUserId : null;
    try {
      if (!user || typeof undoId !== 'string' || !undoId) {
        throw Object.assign(new Error('invalid notice'), { code: 'VALIDATION' });
      }
      const message = buildUndoNotice({ liffBase: liffAppUrl, undoId, maskedAccount });
      const ticket = await breaker.permit();
      try {
        await messaging.push({ to: user, messages: [message] });
        recordSafely(breaker, ticket, null);
      } catch (error) {
        recordSafely(breaker, ticket, error);
        throw error;
      }
    } catch (error) {
      log('warn', 'LINE connect notice failed', {
        code: safeCode(error),
        user: user ? userHash(user) : 'unknown'
      });
    }
  }

  return Object.freeze({ connected });
}

module.exports = { createLineConnectNotifier };
