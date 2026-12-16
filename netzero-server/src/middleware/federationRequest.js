const { authenticationError: fail } = require('../errors/applicationError');

function createFederationFeature(getRuntime) {
  return function feature(flag) {
    return function requireFederationFeature(req, res, next) {
      req.federation = getRuntime();
      if (!req.federation || (flag && !req.federation.flags[flag])) {
        return next(fail('NOT_FOUND', 'Sign-in route unavailable'));
      }
      return next();
    };
  };
}

function validateFederationInput(schema, location) {
  return function validateHandoff(req, res, next) {
    const { error, value } = schema.validate(req[location]);
    if (error) return next(fail('INVALID_REQUEST', 'Check the sign-in request'));
    req.validated = { federation: value };
    return next();
  };
}

function browserInput(...types) {
  return function validateFederationBrowserInput(req, res, next) {
    if (req.headers.origin !== req.federation.origin) return next(fail('CSRF_REJECTED'));
    if (!req.is(types)) return next(fail('INVALID_REQUEST'));
    return next();
  };
}

function requireLocalHandoff(req, res, next) {
  if (!req.federation.flags.localHandoff) return next(fail('NOT_FOUND'));
  return next();
}

module.exports = {
  createFederationFeature,
  validateFederationInput,
  requireLocalHandoff,
  federationJson: browserInput('application/json'),
  federationCredentials: browserInput('application/json', 'application/x-www-form-urlencoded')
};
