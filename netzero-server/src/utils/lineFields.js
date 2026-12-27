const Joi = require('joi');

// LINE request fields shared by the LINE and reservation validators. They live here because
// validators may not import one another.

// A LINE ID token is a JWT; this bounds the size before anything reads it.
const idTokenField = Joi.string().min(1).max(4096);

// Capability ids (order tickets, undo offers) are 32 random bytes as base64url. A refusal names
// the field but never repeats the submitted value, so a 400 body cannot reflect one.
const capabilityIdField = Joi.string()
  .pattern(/^[A-Za-z0-9_-]{43}$/)
  .messages({ 'string.pattern.base': '{{#label}} is not a valid id' });

// The LINE ID a person types so sellers can find them. It is not LINE's internal user id. The
// refusal never repeats the value.
const contactLineIdField = Joi.string()
  .trim()
  .lowercase()
  .pattern(/^@?[a-z0-9._-]{1,20}$/)
  .allow('', null)
  .messages({
    'string.pattern.base': 'Enter a LINE ID using letters, numbers, dots, dashes or underscores'
  });

module.exports = { idTokenField, capabilityIdField, contactLineIdField };
