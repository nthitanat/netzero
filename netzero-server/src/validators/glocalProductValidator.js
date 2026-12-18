const Joi = require('joi');
const config = require('../config/env');
const { isCommunitySlug } = require('../utils/glocalCatalog');
const { PRODUCT_CATEGORIES } = require('../utils/productCategories');

const MAX_PAGE_SIZE = config.pagination.maxPageSize;

const catalogQuery = Joi.object({
  communitySlug: Joi.string().custom((value, helpers) =>
    isCommunitySlug(value) ? value : helpers.error('any.invalid')
  ),
  category: Joi.string().valid(...PRODUCT_CATEGORIES),
  featured: Joi.boolean(),
  limit: Joi.number().integer().min(1).max(MAX_PAGE_SIZE),
  offset: Joi.number().integer().min(0)
});
const catalogProductParams = Joi.object({ id: Joi.number().integer().positive().required() });

module.exports = { catalogQuery, catalogProductParams };
