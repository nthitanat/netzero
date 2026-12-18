const Joi = require('joi');

// A LINE ID token is a JWT; this bounds the size before anything reads it.
const idToken = Joi.string().min(1).max(4096).required();
// 32 random bytes as base64url (design 6.13).
const undoId = Joi.string().pattern(/^[A-Za-z0-9_-]{43}$/);

const idTokenBody = Joi.object({ idToken }).required();
const connectBody = Joi.object({
  idToken,
  confirm: Joi.boolean().strict().valid(true).required()
}).required();
// undoId is optional: without it the service undoes the newest open connect for the LINE id.
const undoBody = Joi.object({ idToken, undoId }).required();
const unlinkBody = Joi.object({ password: Joi.string().min(1).max(100).required() }).required();

module.exports = { idTokenBody, connectBody, undoBody, unlinkBody };
