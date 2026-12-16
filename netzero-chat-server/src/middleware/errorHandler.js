function notFound(req, res) {
  return res.status(404).json({
    success: false,
    message: `Chat API endpoint not found: ${req.method} ${req.originalUrl}`,
    timestamp: new Date().toISOString()
  });
}

function errorHandler(error, req, res, next) {
  if (res.destroyed) return;
  if (res.headersSent) return res.destroy();
  console.error('Chat Server error:', {
    requestId: req.id,
    code: error.statusCode ? error.code : 'REQUEST_FAILED',
    name: error.name,
    method: req.method
  });

  if (error.code === 'SERVICE_BUSY') res.set('Retry-After', '1');
  let statusCode = error.statusCode || 500;
  let message = error.statusCode ? error.message : 'Internal Server Error';
  let code = error.statusCode && !error.validationIssues ? error.code : undefined;
  if (error.type === 'entity.too.large') {
    statusCode = 413;
    message = 'Request body is too large';
    code = 'PAYLOAD_TOO_LARGE';
  } else if (error.code === 'ER_DUP_ENTRY') {
    statusCode = 409;
    message = 'Duplicate entry';
    code = 'CONFLICT';
  } else if (error.code === 'ER_NO_REFERENCED_ROW_2') {
    statusCode = 400;
    message = 'Referenced record does not exist';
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
    ...(error.validationIssues && { errors: error.validationIssues }),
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

module.exports = { notFound, errorHandler, asyncHandler };
