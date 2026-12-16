const { parseClientProof } = require('./authTransport');
const { verifyAccessToken } = require('../security/jwtProfile');
const { getAuthProfiles } = require('../config/authProfiles');

function createApiAdmission({ apiLimiter, runtime, base }) {
  const exchange = new Set([
    base + '/auth/local-handoff/prepare',
    base + '/auth/sso/complete',
    base + '/auth/refresh',
    base + '/auth/logout'
  ]);
  const resources = new Set([
    base + '/auth/verify',
    base + '/reservations',
    base + '/reservations/my'
  ]);
  return (req, res, next) => {
    if (req.path === '/health' && (req.method === 'GET' || req.method === 'HEAD')) return next();
    const auth = req.headers.authorization;
    const clients = runtime()?.clients;
    if (
      clients &&
      req.method === 'POST' &&
      exchange.has(req.path) &&
      clients.isRegisteredProof(parseClientProof(auth))
    ) {
      return next();
    }
    const product =
      req.path.startsWith(base + '/products/') &&
      /^[1-9]\d{0,14}$/.test(req.path.slice((base + '/products/').length));
    if (
      clients &&
      (req.method === 'GET' || req.method === 'POST') &&
      (resources.has(req.path) || product) &&
      auth?.startsWith('Bearer ') &&
      auth.length <= 16384
    ) {
      try {
        if (
          verifyAccessToken({ token: auth.slice(7), profile: getAuthProfiles().access })
            .client_id === 'glocal-netzero-session'
        )
          return next();
      } catch {
        /* Apply public IP budget. */
      }
    }
    return apiLimiter(req, res, next);
  };
}
module.exports = { createApiAdmission };
