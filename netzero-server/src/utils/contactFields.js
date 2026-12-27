const Joi = require('joi');

// Contact fields shared by the profile update and the LINE contact update. They live here
// because validators may not import one another.
const phoneNumberField = Joi.string().allow('', null);
const addressField = Joi.string().max(500).allow('', null);

// A field left blank is stored as no value.
const blankToNull = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

module.exports = { phoneNumberField, addressField, blankToNull };
