const Joi = require('joi');
const config = require('../config/env');
const { LEVELS, isCoursePublicId, isCourseCategorySlug } = require('../utils/courseCatalog');

const MAX_PAGE_SIZE = config.pagination.maxPageSize;

const slug = () =>
  Joi.string().custom((value, helpers) =>
    isCourseCategorySlug(value) ? value : helpers.error('any.invalid')
  );

const categoryQuery = Joi.object({
  limit: Joi.number().integer().min(1).max(MAX_PAGE_SIZE),
  offset: Joi.number().integer().min(0)
});
const catalogQuery = categoryQuery.keys({
  categorySlug: slug(),
  communitySlug: slug(),
  level: Joi.string().valid(...LEVELS),
  featured: Joi.boolean(),
  cuOnly: Joi.boolean(),
  language: Joi.string().pattern(/^[a-z]{2}$/)
});
const courseParams = Joi.object({
  courseId: Joi.string()
    .custom((value, helpers) => (isCoursePublicId(value) ? value : helpers.error('any.invalid')))
    .required()
});

module.exports = { categoryQuery, catalogQuery, courseParams };
