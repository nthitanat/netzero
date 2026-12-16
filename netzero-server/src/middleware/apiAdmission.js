const { parseClientProof } = require('./authTransport');
const { verifyAccessToken } = require('../security/jwtProfile');
const { getAuthProfiles } = require('../config/authProfiles');
const { isCommunitySlug } = require('../utils/glocalCatalog');

const CATALOG_PRODUCT_ID = /^[1-9]\d{0,14}$/;

function createApiAdmission({ apiLimiter, catalogLimiter, runtime, base }) {
  function isPublicCatalogRead(req) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (req.path === base + '/glocal/products' || req.path === base + '/communities') return true;
    const productPrefix = base + '/glocal/products/';
    if (req.path.startsWith(productPrefix)) {
      return CATALOG_PRODUCT_ID.test(req.path.slice(productPrefix.length));
    }
    const communityPrefix = base + '/communities/';
    if (req.path.startsWith(communityPrefix)) {
      return isCommunitySlug(req.path.slice(communityPrefix.length));
    }
    return false;
  }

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
    if (catalogLimiter && isPublicCatalogRead(req)) return catalogLimiter(req, res, next);
    return apiLimiter(req, res, next);
  };
}
module.exports = { createApiAdmission };
