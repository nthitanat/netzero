const Joi = require('joi');
const { imageVersionQuery } = require('../utils/imageVersionQuery');

const positiveId = Joi.string()
  .pattern(/^[1-9]\d{0,14}$/)
  .custom((value) => Number(value));

const courseImageParams = Joi.object({
  courseId: positiveId.required(),
  imageId: positiveId.required()
});

module.exports = { courseImageParams, imageVersionQuery };
