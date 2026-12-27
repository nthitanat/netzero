const Joi = require('joi');
const { phoneNumberField, addressField } = require('../utils/contactFields');
const { idTokenField, capabilityIdField, contactLineIdField } = require('../utils/lineFields');

const idToken = idTokenField.required();
// 32 random bytes as base64url (design 6.13); a refusal never echoes the value.
const undoId = capabilityIdField;

const idTokenBody = Joi.object({ idToken }).required();
// The contact details a person may leave when their account is created; every one is optional.
const accountBody = Joi.object({
  idToken,
  contact: Joi.object({
    phoneNumber: phoneNumberField.max(20),
    address: addressField,
    contactLineId: contactLineIdField
  })
}).required();
const connectBody = Joi.object({
  idToken,
  confirm: Joi.boolean().strict().valid(true).required()
}).required();
// undoId is optional: without it the service undoes the newest open connect for the LINE id.
const undoBody = Joi.object({ idToken, undoId }).required();
const unlinkBody = Joi.object({ password: Joi.string().min(1).max(100).required() }).required();

module.exports = { idTokenBody, accountBody, connectBody, undoBody, unlinkBody };
