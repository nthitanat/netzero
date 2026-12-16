const { applicationError } = require('../errors/applicationError');

function createProviderAdmission(maxActive) {
  let active = 0;
  return async function withProviderAdmission(operation, { signal } = {}) {
    signal?.throwIfAborted();
    if (active >= maxActive)
      throw applicationError('SERVICE_BUSY', 'AI service is temporarily busy');
    active += 1;
    try {
      return await operation();
    } finally {
      active -= 1;
    }
  };
}

module.exports = { createProviderAdmission };
