const { verifyAccessToken } = require('../security/jwtProfile');
const { getClientPolicy, isBuyerRouteAllowed } = require('../security/clientPolicy');
const { getAuthProfiles } = require('../config/authProfiles');
const { applicationError } = require('../errors/applicationError');

const MAX_AUTHORIZATION_LENGTH = 16384;

function verifyDefaultAccess(token) {
  return verifyAccessToken({ token, profile: getAuthProfiles().access });
}

// Limits a verified buyer-only client (LINE) to the routes its policy lists. Any other request,
// including an unverifiable token, passes: each route's own authentication still decides.
function createClientScope({ base, verifyAccess = verifyDefaultAccess }) {
  const prefix = `${base}/`.toLowerCase();

  function buyerOnlyClient(req) {
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ') || auth.length > MAX_AUTHORIZATION_LENGTH) return false;
    try {
      const payload = verifyAccess(auth.slice(7));
      return getClientPolicy(payload?.client_id)?.isBuyerOnly === true;
    } catch {
      return false;
    }
  }

  return (req, res, next) => {
    // Express matches routes case-insensitively, so the base is compared the same way. The rest
    // of the path stays raw so the allow-list sees exactly what the router will.
    if (!req.path.toLowerCase().startsWith(prefix) || !buyerOnlyClient(req)) return next();
    if (isBuyerRouteAllowed(req.method, req.path.slice(base.length))) return next();
    return next(applicationError('FORBIDDEN', 'This route is not available from LINE'));
  };
}

module.exports = { createClientScope };
