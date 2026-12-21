const Joi = require('joi');
const ref = Joi.string().pattern(/^[A-Za-z0-9_-]{43}$/);
const proof = {
  codeChallenge: ref.required(),
  codeChallengeMethod: Joi.string().valid('S256').required()
};
const clientBinding = {
  attemptId: ref.required(),
  nonce: ref.required(),
  redirectUri: Joi.string().max(512).required(),
  clientId: Joi.string().valid('glocal-netzero-session', 'netzero-public').required(),
  purpose: Joi.string().valid('netzero_local_session', 'netzero_asem_session').required()
};
const browser = {
  attemptId: ref.required(),
  state: ref.required(),
  nonce: ref.required(),
  ...proof,
  returnTarget: Joi.string().valid('home', 'netzero-market').required()
};
const publicBrowser = {
  ...browser,
  returnTarget: Joi.string().valid('home', 'netzero-market', 'liff-link').required()
};
const prepare = Joi.object({
  ...clientBinding,
  ...browser,
  mode: Joi.string().valid('login', 'register', 'asem').required(),
  browserScope: ref
});
const localStart = Joi.object({ preparation: ref.required() });
const asemStart = Joi.alternatives(localStart, Joi.object(publicBrowser));
const callback = Joi.object({ state: ref.required(), code: ref.required() });
const complete = Joi.object({
  ...clientBinding,
  code: ref.required(),
  codeVerifier: Joi.string()
    .pattern(/^[A-Za-z0-9._~-]{43,128}$/)
    .required()
});
const interactionBinding = {
  interactionId: ref.required(),
  csrf: Joi.string()
    .pattern(/^[a-f0-9]{64}$/)
    .required(),
  inputRevision: Joi.number().integer().min(1).max(4294967295).required()
};
const interaction = { ...interactionBinding, password: Joi.string().max(256).required() };
const nameFields = {
  firstName: Joi.string().max(50).required(),
  lastName: Joi.string().max(50).required(),
  phoneNumber: Joi.string().max(80).allow(''),
  address: Joi.string().max(500).allow('')
};
const email = Joi.string().email().max(255).required();
const login = Joi.object({ ...interaction, email });
const register = Joi.object({ ...interaction, ...nameFields, email });
const enroll = Joi.object({ ...interaction, ...nameFields });
const link = Joi.object({ ...interaction, confirm: Joi.string().valid('yes').required() });
const revise = Joi.object(interactionBinding);
const unlink = Joi.object({ password: Joi.string().max(256).required() });
module.exports = {
  prepare,
  localStart,
  asemStart,
  callback,
  complete,
  login,
  register,
  enroll,
  link,
  revise,
  unlink
};
