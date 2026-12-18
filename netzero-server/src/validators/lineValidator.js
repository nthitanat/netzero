const Joi = require('joi');
const { phoneNumberField, addressField } = require('../utils/contactFields');
const { idTokenField, capabilityIdField } = require('../utils/lineFields');

// Both fields are sent every time (a person clears one with '' or null). The phone limit is the
// column width, so a long value is a 400 and not a database error.
const contactBody = Joi.object({
  phoneNumber: phoneNumberField.max(20).required(),
  address: addressField.required()
}).required();

// The opener's ID token and the order ticket id from the LIFF URL (design 6.10).
const orderTicketCheckBody = Joi.object({
  ticketId: capabilityIdField.required(),
  idToken: idTokenField.required()
}).required();

module.exports = { contactBody, orderTicketCheckBody };
