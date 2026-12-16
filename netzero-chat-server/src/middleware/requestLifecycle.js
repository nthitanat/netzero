const { randomUUID } = require('node:crypto');
const { applicationError } = require('../errors/applicationError');

const DEFAULT_DEADLINE_MS = 120000;

function createRequestLifecycle({ timeoutMs = DEFAULT_DEADLINE_MS, log = console.info } = {}) {
  return function requestLifecycle(req, res, next) {
    const requestId = randomUUID();
    const startedAt = Date.now();
    const controller = new AbortController();
    req.id = requestId;
    req.executionContext = Object.freeze({
      requestId,
      signal: controller.signal,
      deadlineAt: startedAt + timeoutMs
    });
    res.setHeader('X-Request-ID', requestId);

    const timer = setTimeout(() => {
      controller.abort(applicationError('REQUEST_TIMEOUT', 'Request deadline exceeded'));
      if (res.headersSent && !res.writableFinished) res.destroy();
    }, timeoutMs);
    timer.unref();

    function onRequestClose() {
      if (!req.complete)
        controller.abort(applicationError('REQUEST_ABORTED', 'Request interrupted'));
    }

    function onResponseSettled() {
      clearTimeout(timer);
      req.off('close', onRequestClose);
      res.off('finish', onResponseSettled);
      res.off('close', onResponseSettled);
      if (!res.writableFinished) {
        controller.abort(applicationError('REQUEST_ABORTED', 'Request interrupted'));
      }
      log('API request', {
        requestId,
        method: req.method,
        route: typeof req.route?.path === 'string' ? req.route.path : null,
        status: res.writableFinished ? res.statusCode : null,
        outcome: controller.signal.reason?.code || 'REPLIED',
        durationMs: Date.now() - startedAt
      });
    }

    req.once('close', onRequestClose);
    res.once('finish', onResponseSettled);
    res.once('close', onResponseSettled);
    next();
  };
}

module.exports = { createRequestLifecycle };
