const Joi = require('joi');

// Contact fields shared by the profile update and the LINE contact update. They live here
// because validators may not import one another.
const phoneNumberField = Joi.string().allow('', null);
const addressField = Joi.string().max(500).allow('', null);

module.exports = { phoneNumberField, addressField };
