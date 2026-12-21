const Joi = require('joi');

// A LINE delivery: the bot's id and at most 100 events. Each event is passed on whole (its
// fields are checked by the event service); unknown top-level fields are dropped.
const webhookBody = Joi.object({
  destination: Joi.string().min(1).max(64).required(),
  events: Joi.array().items(Joi.object().unknown(true)).max(100).required()
}).required();

module.exports = { webhookBody };
