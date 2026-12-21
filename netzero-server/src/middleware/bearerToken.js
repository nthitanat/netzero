// Longer Authorization headers carry no token, for route authentication and the scope alike.
const MAX_AUTHORIZATION_LENGTH = 16384;

// The one place a request's bearer token is read. Route authentication and the LINE client scope
// both use it, so the scope always judges the exact token the route will authenticate.
function readBearerToken(req) {
  const header = req.headers.authorization || '';
  if (header.length > MAX_AUTHORIZATION_LENGTH) return null;
  const [scheme, token] = header.split(' ');
  return scheme === 'Bearer' && token ? token : null;
}

module.exports = { readBearerToken };
