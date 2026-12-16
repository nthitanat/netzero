const { withDatabaseRead, withTransaction } = require('./database');
const { applicationError } = require('../errors/applicationError');

const MAX_ACTIVE_WRITES = 6;
const MAX_QUEUED_WRITES = 12;
const WRITE_WAIT_MS = 250;

function createWriteAdmission({
  maxActive = MAX_ACTIVE_WRITES,
  maxQueued = MAX_QUEUED_WRITES,
  waitMs = WRITE_WAIT_MS
} = {}) {
  const waiters = new Set();
  let active = 0;

  function unavailable() {
    return applicationError('SERVICE_BUSY', 'Product writes are temporarily busy');
  }

  function release() {
    const next = waiters.values().next().value;
    if (next) next();
    else active -= 1;
  }

  return async function acquire(signal) {
    signal?.throwIfAborted();
    if (active < maxActive) {
      active += 1;
      return release;
    }
    if (waiters.size >= maxQueued) throw unavailable();
    return new Promise((resolve, reject) => {
      function cleanup() {
        waiters.delete(admit);
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
      }
      function admit() {
        cleanup();
        resolve(release);
      }
      function cancel() {
        cleanup();
        reject(signal.reason);
      }
      const timer = setTimeout(() => {
        cleanup();
        reject(unavailable());
      }, waitMs);
      waiters.add(admit);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  };
}

const acquireWriteSlot = createWriteAdmission();

async function withProductDatabaseWork({ kind, operation }, context = {}) {
  if (kind === 'read') return withDatabaseRead(operation, context);
  const release = await acquireWriteSlot(context.signal);
  let acquisition;
  try {
    return await withTransaction(operation, {
      ...context,
      onAcquisitionPending(pending) {
        acquisition = pending;
      }
    });
  } finally {
    // A timed-out mysql2 acquisition can still occupy a bounded pool-queue slot.
    if (acquisition) acquisition.then(release, release);
    else release();
  }
}

module.exports = { withProductDatabaseWork, createWriteAdmission };
