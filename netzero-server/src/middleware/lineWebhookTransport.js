const express = require('express');
const { applicationError } = require('../errors/applicationError');

const BODY_LIMIT = '64kb';

// The LINE webhook's transport: the raw body (at most 64 KB), then the signature over those exact
// bytes, then the JSON. It mounts before the global JSON parser. `getVerifier()` returns the
// runtime's signature checker, or null while the feature is off: then the request skips to the
// next route, which answers 200 so LINE does not keep redelivering. The secret, the signature
// and the body are never logged or put in an error.
function createLineWebhookTransport({ getVerifier }) {
  const readRaw = express.raw({ type: 'application/json', limit: BODY_LIMIT });

  function verify(req, res, next) {
    const verifier = getVerifier();
    if (typeof verifier !== 'function') return next('route');
    const raw = req.body;
    if (!Buffer.isBuffer(raw) || !verifier(raw, req.headers['x-line-signature'])) {
      return next(applicationError('UNAUTHORIZED', 'Invalid signature'));
    }
    try {
      req.body = JSON.parse(raw.toString('utf8'));
    } catch {
      return next(applicationError('VALIDATION', 'Invalid JSON format'));
    }
    return next();
  }

  return [readRaw, verify];
}

module.exports = { createLineWebhookTransport };
