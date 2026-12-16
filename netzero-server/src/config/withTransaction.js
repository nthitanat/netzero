const { applicationError } = require('../errors/applicationError');

const ACQUIRE_TIMEOUT_MS = 5000;
const COMMAND_TIMEOUT_MS = 15000;
const CLEANUP_TIMEOUT_MS = 2000;

function reportCleanupError(error, requestId, step) {
  console.error('Database connection cleanup failed', {
    requestId,
    step,
    code: error.code || 'DATABASE_ERROR'
  });
}

function discardConnection(connection, requestId) {
  try {
    connection.destroy();
  } catch (error) {
    reportCleanupError(error, requestId, 'destroy');
  }
}

async function releaseConnection(connection, requestId, primaryError) {
  try {
    await connection.release();
  } catch (error) {
    if (primaryError) primaryError.releaseError = error;
    reportCleanupError(error, requestId, 'release');
    discardConnection(connection, requestId);
  }
}

function acquireConnection(pool, { signal, requestId, acquireTimeoutMs, onAcquisitionPending }) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    let hasExpired = false;
    function cleanup() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    function expire(error) {
      hasExpired = true;
      cleanup();
      reject(error);
    }
    function onAbort() {
      expire(signal.reason);
    }
    const timer = setTimeout(() => {
      expire(applicationError('SERVICE_BUSY', 'Database is temporarily busy'));
    }, acquireTimeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    // mysql2 may still deliver a connection after the application has stopped waiting.
    let pending;
    try {
      pending = pool.getConnection();
    } catch (error) {
      expire(applicationError('SERVICE_BUSY', 'Database is temporarily busy', { cause: error }));
      return;
    }
    const acquisition = Promise.resolve(pending).then(
      async (connection) => {
        cleanup();
        if (hasExpired) await releaseConnection(connection, requestId);
        else resolve(connection);
      },
      (error) => {
        cleanup();
        if (!hasExpired)
          reject(
            applicationError('SERVICE_BUSY', 'Database is temporarily busy', { cause: error })
          );
      }
    );
    onAcquisitionPending?.(acquisition);
  });
}

function runCommand(operation, { timeoutMs, signal, cleanupTimeoutMs, discard }) {
  return new Promise((resolve, reject) => {
    let abortTimer;
    function cleanup() {
      clearTimeout(timer);
      clearTimeout(abortTimer);
      signal?.removeEventListener('abort', onAbort);
    }
    function expire(error) {
      cleanup();
      discard();
      reject(error);
    }
    function onAbort() {
      abortTimer = setTimeout(() => expire(signal.reason), cleanupTimeoutMs);
    }
    const timer = setTimeout(() => {
      expire(
        signal?.reason ?? applicationError('DATABASE_TIMEOUT', 'Database operation timed out')
      );
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    Promise.resolve()
      .then(() => {
        signal?.throwIfAborted();
        return operation();
      })
      .then(
        (result) => {
          cleanup();
          resolve(result);
        },
        (error) => {
          cleanup();
          reject(error);
        }
      );
  });
}

function createDatabaseWork(
  pool,
  {
    acquireTimeoutMs = ACQUIRE_TIMEOUT_MS,
    commandTimeoutMs = COMMAND_TIMEOUT_MS,
    cleanupTimeoutMs = CLEANUP_TIMEOUT_MS
  } = {},
  isWrite
) {
  return async function withDatabaseWork(operation, context = {}) {
    const { signal, requestId, onAcquisitionPending } = context;
    const connection = await acquireConnection(pool, {
      signal,
      requestId,
      acquireTimeoutMs,
      onAcquisitionPending
    });
    let hasDiscarded = false;
    let hasBegun = false;
    let hasDispatchedCommit = false;
    let primaryError;

    function discard() {
      if (hasDiscarded) return;
      hasDiscarded = true;
      discardConnection(connection, requestId);
    }
    function command(operation, { timeoutMs = commandTimeoutMs, cancellable = false } = {}) {
      return runCommand(operation, {
        timeoutMs,
        signal: cancellable ? signal : undefined,
        cleanupTimeoutMs,
        discard
      });
    }
    async function execute(method, args) {
      signal?.throwIfAborted();
      if (hasDiscarded) throw applicationError('DATABASE_TIMEOUT', 'Database operation timed out');
      return command(() => connection[method](...args), { cancellable: true });
    }

    try {
      signal?.throwIfAborted();
      if (isWrite) {
        // A failed BEGIN may leave the session state uncertain until cleanup completes.
        hasBegun = true;
        await command(() => connection.beginTransaction(), { cancellable: true });
      }
      signal?.throwIfAborted();
      const tx = {
        execute: (...args) => execute('execute', args),
        query: (...args) => execute('query', args),
        destroy: discard
      };
      const result = await operation(tx);
      signal?.throwIfAborted();
      if (isWrite) {
        await command(() => {
          signal?.throwIfAborted();
          hasDispatchedCommit = true;
          return connection.commit();
        });
      }
      return result;
    } catch (error) {
      primaryError = error;
      if (hasDispatchedCommit) error.commitOutcomeUnknown = true;
      if (hasBegun && !hasDiscarded) {
        try {
          await command(() => connection.rollback(), { timeoutMs: cleanupTimeoutMs });
        } catch (rollbackError) {
          error.rollbackError = rollbackError;
          reportCleanupError(rollbackError, requestId, 'rollback');
          discard();
        }
      }
      throw error;
    } finally {
      if (!hasDiscarded) await releaseConnection(connection, requestId, primaryError);
    }
  };
}

function createTransactionRunner(pool, options) {
  return createDatabaseWork(pool, options, true);
}

function createReadRunner(pool, options) {
  return createDatabaseWork(pool, options, false);
}

module.exports = { createTransactionRunner, createReadRunner };
