const Joi = require('joi');
const { phoneNumberField, addressField } = require('../utils/contactFields');

// Both fields are sent every time (a person clears one with '' or null). The phone limit is the
// column width, so a long value is a 400 and not a database error.
const contactBody = Joi.object({
  phoneNumber: phoneNumberField.max(20).required(),
  address: addressField.required()
}).required();

module.exports = { contactBody };
