const config = require('../config/env');
const { applicationError } = require('../errors/applicationError');

function noStore(req, res, next) {
  req.sensitiveAuth = true;
  res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache', 'Referrer-Policy': 'no-referrer' });
  next();
}

function requireAuthJson(req, res, next) {
  if (req.headers.origin && !config.cors.origin.includes(req.headers.origin)) {
    return next(applicationError('FORBIDDEN', 'Origin not allowed'));
  }
  if (!req.is('application/json')) return next(applicationError('INVALID_REQUEST', 'JSON request required'));
  return next();
}


function parseClientProof(authorization) {
  if (typeof authorization !== 'string' || authorization.length > 512) return null;
  const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(authorization);
  if (!match) return null;
  const decoded = Buffer.from(match[1], 'base64');
  if (decoded.toString('base64') !== match[1]) return null;
  const parts = /^([a-z][a-z0-9_-]{0,63}):([A-Za-z0-9_-]{43})$/.exec(decoded.toString('utf8'));
  return parts ? { clientId: parts[1], secret: parts[2] } : null;
}
function readClientProof(req, res, next) {
  const authorization = req.headers.authorization;
  if (!authorization || authorization.startsWith('Bearer ')) return next();
  const proof = parseClientProof(authorization);
  if (!proof || (process.env.NODE_ENV === 'production' && !req.secure)) {
    return next(applicationError('INVALID_CLIENT', 'Invalid client authentication'));
  }
  req.authClient = proof;
  return next();
}
module.exports = { noStore, requireAuthJson, readClientProof, parseClientProof };
