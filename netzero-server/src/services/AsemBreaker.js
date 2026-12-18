const { createProviderBreaker } = require('./ProviderBreaker');

const createAsemBreaker = (options) => createProviderBreaker({ ...options, provider: 'asem' });
module.exports = { createAsemBreaker };
