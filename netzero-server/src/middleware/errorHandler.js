const { ERROR_STATUS } = require('../errors/applicationError');
const AUTH_MESSAGES = Object.freeze({
  INVALID_CLIENT: 'Invalid client authentication',
  INVALID_GRANT: 'Invalid or expired authentication proof',
  REAUTHENTICATION_REQUIRED: 'Sign in again to continue',
  REFRESH_REUSED: 'Sign in again to continue',
  ACCOUNT_INACTIVE: 'Account is not available',
  AUTH_NOT_READY: 'Authentication is temporarily unavailable'
});

function errorHandler(error, req, res, next) {
  if (res.destroyed) return;
  if (res.headersSent) return res.destroy();
  const typed = Object.hasOwn(ERROR_STATUS, error.code);
  console.error('Request error:', {
    requestId: req.id,
    name: error.name,
    code: typed ? error.code : 'REQUEST_FAILED'
  });

  if (error.code === 'AUTH_OVERLOADED' || error.code === 'SERVICE_BUSY')
    res.set('Retry-After', '1');
  let statusCode = (typed && ERROR_STATUS[error.code]) || error.statusCode || 500;
  let message =
    AUTH_MESSAGES[error.code] ||
    (error.statusCode && (!req.sensitiveAuth || statusCode < 500)
      ? error.message
      : 'Internal server error');
  let code = typed || error.statusCode ? error.code : undefined;

  if (error.type === 'entity.too.large') {
    statusCode = 413;
    message = 'Request body is too large';
    code = 'PAYLOAD_TOO_LARGE';
  } else if (error.code === 'ER_DUP_ENTRY') {
    statusCode = 409;
    message = 'Duplicate field value entered';
    code = 'CONFLICT';
  } else if (error.name === 'ValidationError' && error.errors) {
    statusCode = 400;
    message = Object.values(error.errors)
      .map((value) => value.message)
      .join(', ');
    code = 'VALIDATION';
  } else if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
    statusCode = 400;
    message = 'Invalid JSON format';
    code = 'VALIDATION';
  }

  return res.status(statusCode).json({
    success: false,
    message,
    ...(code && { code }),
    timestamp: new Date().toISOString()
  });
}

function notFound(req, res) {
  const path = req.sensitiveAuth ? '/auth' : req.originalUrl;
  return res.status(404).json({
    success: false,
    message: `Route not found - ${path}`,
    path,
    method: req.method,
    timestamp: new Date().toISOString()
  });
}

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve()
      .then(() => handler(req, res, next))
      .catch(next);
  };
}

module.exports = { errorHandler, notFound, asyncHandler };
