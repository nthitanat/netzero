const Joi = require('joi');

// The cache-busting version in image URLs (`?v=<version>`). Every image read route accepts it
// and ignores it for the lookup: the version only makes the URL of a replaced image new.
const imageVersionQuery = Joi.object({ v: Joi.number().integer().positive() });

module.exports = { imageVersionQuery };
