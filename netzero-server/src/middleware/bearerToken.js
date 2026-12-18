// The one place a request's bearer token is read. Route authentication and the LINE client scope
// both use it, so the scope always judges the exact token the route will authenticate.
function readBearerToken(req) {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  return scheme === 'Bearer' && token ? token : null;
}

module.exports = { readBearerToken };
