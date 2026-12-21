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

module.exports = { idTokenField, capabilityIdField };
