const ERROR_STATUS = Object.freeze({
  VALIDATION: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  EXTERNAL: 503,
  DATABASE_UNAVAILABLE: 500,
  DATABASE_TIMEOUT: 503,
  SERVICE_BUSY: 503,
  REQUEST_TIMEOUT: 504,
  REQUEST_ABORTED: 499,
  INVALID_RANGE: 416,
  PAYLOAD_TOO_LARGE: 413,
  IMAGE_UNAVAILABLE: 503,
  INVALID_REQUEST: 400,
  INVALID_PROOF: 400,
  CSRF_REJECTED: 403,
  INPUT_CONFLICT: 409,
  ATTEMPT_SUPERSEDED: 409,
  ACCOUNT_LINK_REQUIRED: 409,
  IDENTITY_MISMATCH: 409,
  ATTEMPT_EXPIRED: 410,
  AUTH_OVERLOADED: 429,
  PROVIDER_UNAVAILABLE: 503,
  INVALID_CLIENT: 401,
  INVALID_GRANT: 401,
  REAUTHENTICATION_REQUIRED: 401,
  REFRESH_REUSED: 401,
  ACCOUNT_INACTIVE: 403,
  AUTH_NOT_READY: 503,
  ORDER_TICKET_NOT_YOURS: 403,
  ORDER_TICKET_EXPIRED: 410
});

function applicationError(code, message, options = {}) {
  const error = new Error(message, options);
  error.code = code;
  error.statusCode = ERROR_STATUS[code];
  return error;
}

function authenticationError(code, message = 'Sign-in request could not proceed') {
  return applicationError(code, message);
}

module.exports = { applicationError, authenticationError, ERROR_STATUS };
