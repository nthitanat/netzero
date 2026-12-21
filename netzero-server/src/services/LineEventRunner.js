// Background-work helpers for the LINE event service (design 6.11): the isolated runner, the
// safe logger, the daily cap and abort-aware waiting. Nothing here touches a provider or SQL.
const { randomUUID } = require('node:crypto');

const DAY_MS = 24 * 60 * 60 * 1000;
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000; // Asia/Bangkok has no daylight saving
const SAFE_CODE = /^[A-Z][A-Z0-9_]{1,47}$/;
const SYSTEM_CLOCK = Object.freeze({
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id)
});

const seconds = (ms) => Math.floor(ms / 1000);
// Only a well-formed application code is logged; anything else (messages, numbers) is generic.
const safeCode = (error) =>
  typeof error?.code === 'string' && SAFE_CODE.test(error.code) ? error.code : 'LINE_EVENT_FAILED';
const deadlineError = (message) => Object.assign(new Error(message), { code: 'LINE_DEADLINE' });

// Logs never hold message text, reply tokens or raw LINE ids: callers pass codes, counts and
// hashes only. A broken logger never breaks background work.
function createSafeLog(logger) {
  return function log(level, message, data) {
    try {
      (logger?.[level] || logger?.log)?.call(logger, message, data);
    } catch {
      // Ignored on purpose.
    }
  };
}

// Records a breaker outcome without ever rejecting; only PROVIDER_UNAVAILABLE counts (R-7).
function createRecorder(log) {
  return function recordSafely(breaker, ticket, error) {
    const failed = error?.code === 'PROVIDER_UNAVAILABLE';
    Promise.resolve()
      .then(() => breaker.record(ticket, failed))
      .catch((recordError) =>
        log('warn', 'LINE breaker record failed', { code: safeCode(recordError) })
      );
  };
}

// The global daily AI cap. In memory, so it holds for this one process only (NetZero runs one
// server process); it resets at midnight Asia/Bangkok and starts at zero after a restart.
function createDailyCounter(limit, now) {
  let day = null;
  let used = 0;
  return function take() {
    const today = Math.floor((now() + BANGKOK_OFFSET_MS) / DAY_MS);
    if (today !== day) {
      day = today;
      used = 0;
    }
    if (used >= limit) return false;
    used += 1;
    return true;
  };
}

// Rejects when the signal aborts; the abandoned promise stays observed by its owner.
function untilAborted(promise, signal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}

// Waits `ms`, or less if the signal aborts first; never rejects.
function sleep(clock, ms, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = clock.setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    function done() {
      clock.clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

// At most `limit` operations run at once; the rest wait in order. A waiter whose signal aborts
// leaves the queue and rejects with the signal's reason, so no event waits past its deadline.
function createSemaphore(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new TypeError('Semaphore limit must be positive');
  let active = 0;
  const waiters = [];
  function release() {
    const next = waiters.shift();
    if (next)
      next(); // the slot passes straight to the next waiter
    else active -= 1;
  }
  function acquire(signal) {
    if (active < limit) {
      active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const onAbort = () => {
        const index = waiters.indexOf(grant);
        if (index >= 0) waiters.splice(index, 1);
        reject(signal.reason);
      };
      function grant() {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }
      waiters.push(grant);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
  async function run(operation, { signal } = {}) {
    await acquire(signal);
    try {
      return await operation();
    } finally {
      release();
    }
  }
  return { run, active: () => active, waiting: () => waiters.length };
}

// Every background task runs through runInBackground: it catches everything, logs once with the
// correlation id and code only, never rethrows, and has its own AbortController that aborts at
// its deadline (never the finished request's signal).
function createBackgroundRunner({ clock, log, deadlineMs: defaultDeadlineMs }) {
  const tasks = new Set();
  function runInBackground(task, { deadlineMs = defaultDeadlineMs, correlationId } = {}) {
    const id = correlationId || randomUUID();
    const controller = new AbortController();
    const timer = clock.setTimeout(() => controller.abort(deadlineError('deadline')), deadlineMs);
    const run = (async () => {
      try {
        await task(controller.signal, id);
      } catch (error) {
        log('warn', 'LINE event failed', { correlationId: id, code: safeCode(error) });
      } finally {
        clock.clearTimeout(timer);
      }
    })();
    tasks.add(run);
    run.then(() => tasks.delete(run));
    return run;
  }
  // Resolves once no background task is running (tests and graceful shutdown).
  async function idle() {
    while (tasks.size) await Promise.all([...tasks]);
  }
  return { runInBackground, idle, size: () => tasks.size };
}

// The read service seen through `semaphore`: `reads(signal)` gives the same functions, each run
// under a slot; one still waiting for a slot gives up when the signal aborts.
function createLimitedReads(read, semaphore) {
  return function reads(signal) {
    const limited = {};
    for (const [name, fn] of Object.entries(read || {})) {
      if (typeof fn !== 'function') continue;
      limited[name] = (...args) => semaphore.run(() => fn.apply(read, args), { signal });
    }
    return Object.freeze(limited);
  };
}

module.exports = {
  SYSTEM_CLOCK,
  seconds,
  safeCode,
  deadlineError,
  createSafeLog,
  createRecorder,
  createDailyCounter,
  untilAborted,
  sleep,
  createSemaphore,
  createLimitedReads,
  createBackgroundRunner
};
