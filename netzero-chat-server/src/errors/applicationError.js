const STATUS_BY_CODE = Object.freeze({
  VALIDATION: 400,
  UNAUTHORIZED: 401,
  NOT_FOUND: 404,
  CONFLICT: 409,
  AI_UNAVAILABLE: 502,
  EXTERNAL: 503,
  DATABASE_TIMEOUT: 503,
  SERVICE_BUSY: 503,
  REQUEST_TIMEOUT: 504,
  REQUEST_ABORTED: 499,
  DATABASE_UNAVAILABLE: 500
});

function applicationError(code, message, options = {}) {
  const error = new Error(message, { cause: options.cause });
  if (!options.omitCode) error.code = code;
  if (options.validationIssues) error.validationIssues = options.validationIssues;
  error.statusCode = STATUS_BY_CODE[code] || 500;
  return error;
}

module.exports = { applicationError };
