const { parseClientProof } = require('./authTransport');
const { verifyAccessToken } = require('../security/jwtProfile');
const { CLIENT_IDS } = require('../security/clientPolicy');
const { getAuthProfiles } = require('../config/authProfiles');
const { isCommunitySlug } = require('../utils/glocalCatalog');
const { isCoursePublicId } = require('../utils/courseCatalog');

const CATALOG_PRODUCT_ID = /^[1-9]\d{0,14}$/;
// Binary image reads. The JSON list /products/:id/images is not one of them. The member photo
// path is the signed-in editor preview; its PUT and DELETE are writes and keep the general budget.
const IMAGE_PATHS = [
  /^\/products\/[1-9]\d{0,14}\/(?:thumbnail|cover)$/,
  /^\/products\/[1-9]\d{0,14}\/images\/[1-9]\d{0,14}$/,
  /^\/events\/[1-9]\d{0,14}\/(?:thumbnail|poster)$/,
  /^\/communities\/[1-9]\d{0,14}\/images\/[1-9]\d{0,14}$/,
  /^\/courses\/[1-9]\d{0,14}\/images\/[1-9]\d{0,14}$/,
  /^\/communities\/[1-9]\d{0,14}\/members\/[1-9]\d{0,14}\/photo$/
];

const GLOCAL_SESSION_CLIENT_ID = CLIENT_IDS.GLOCAL;
const MAX_AUTHORIZATION_LENGTH = 16384;

function verifyGlocalAccess(token) {
  return verifyAccessToken({ token, profile: getAuthProfiles().access });
}

function createApiAdmission({
  apiLimiter,
  catalogLimiter,
  imageLimiter,
  glocalSessionLimiter,
  runtime,
  base,
  verifyAccess = verifyGlocalAccess
}) {
  // Glocal's server calls NetZero from one address with each person's own token, so a verified
  // Glocal-session token is counted per account. Any other token keeps the per-address budgets.
  function glocalSessionAccount(req) {
    const auth = req.headers.authorization;
    if (
      !auth?.startsWith('Bearer ') ||
      auth.length > MAX_AUTHORIZATION_LENGTH ||
      !req.path.startsWith(base + '/')
    ) {
      return null;
    }
    try {
      const payload = verifyAccess(auth.slice(7));
      if (payload?.client_id !== GLOCAL_SESSION_CLIENT_ID) return null;
      const account = payload.sub === undefined || payload.sub === null ? '' : String(payload.sub);
      return account === '' ? null : account;
    } catch {
      return null;
    }
  }

  function isImageRead(req) {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') return false;
    if (!req.path.startsWith(base + '/')) return false;
    const relative = req.path.slice(base.length);
    return IMAGE_PATHS.some((pattern) => pattern.test(relative));
  }

  function isPublicCatalogRead(req) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (
      req.path === base + '/glocal/products' ||
      req.path === base + '/communities' ||
      req.path === base + '/glocal/communities' ||
      req.path === base + '/glocal/course-categories' ||
      req.path === base + '/glocal/courses'
    ) {
      return true;
    }
    const courseDetailPrefix = base + '/glocal/courses/';
    if (req.path.startsWith(courseDetailPrefix)) {
      return isCoursePublicId(req.path.slice(courseDetailPrefix.length));
    }
    const glocalCommunityPrefix = base + '/glocal/communities/';
    if (req.path.startsWith(glocalCommunityPrefix)) {
      return isCommunitySlug(req.path.slice(glocalCommunityPrefix.length));
    }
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

  const webhook = base + '/line/webhook';
  const exchange = new Set([
    base + '/auth/local-handoff/prepare',
    base + '/auth/sso/complete',
    base + '/auth/refresh',
    base + '/auth/logout'
  ]);
  return (req, res, next) => {
    if (req.path === '/health' && (req.method === 'GET' || req.method === 'HEAD')) return next();
    // LINE's servers send every delivery from a few addresses: the webhook has its own budget,
    // spent after its signature check (design 6.6).
    if (req.method === 'POST' && req.path === webhook) return next();
    const clients = runtime()?.clients;
    if (
      clients &&
      req.method === 'POST' &&
      exchange.has(req.path) &&
      clients.isRegisteredProof(parseClientProof(req.headers.authorization))
    ) {
      return next();
    }
    if (clients && glocalSessionLimiter) {
      const account = glocalSessionAccount(req);
      if (account) {
        req.glocalSessionAccountId = account;
        return glocalSessionLimiter(req, res, next);
      }
    }
    if (imageLimiter && isImageRead(req)) return imageLimiter(req, res, next);
    if (catalogLimiter && isPublicCatalogRead(req)) return catalogLimiter(req, res, next);
    return apiLimiter(req, res, next);
  };
}
module.exports = { createApiAdmission };
