const Joi = require('joi');
const config = require('../config/env');
const { isCommunitySlug } = require('../utils/glocalCatalog');

const MAX_PAGE_SIZE = config.pagination.maxPageSize;

const catalogQuery = Joi.object({
  limit: Joi.number().integer().min(1).max(MAX_PAGE_SIZE),
  offset: Joi.number().integer().min(0)
});
const catalogCommunityParams = Joi.object({
  slug: Joi.string()
    .custom((value, helpers) => (isCommunitySlug(value) ? value : helpers.error('any.invalid')))
    .required()
});

module.exports = { catalogQuery, catalogCommunityParams };
