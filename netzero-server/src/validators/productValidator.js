const Joi = require('joi');
const config = require('../config/env');

const MAX_PAGE_SIZE = config.pagination.maxPageSize;
const PRODUCT_TYPES = Object.freeze(['market', 'willing', 'barter']);
const MAX_SEARCH_LENGTH = 255;
const MAX_CATEGORY_LENGTH = 100;
const categoryFilter = Joi.string().max(MAX_CATEGORY_LENGTH);
const productOffset = Joi.number().integer().min(0).max(config.productPagination.maxOffset);
const productIdParams = Joi.object({ id: Joi.number().integer().positive().required() });
const productImageParams = Joi.object({
  id: Joi.number().integer().positive().required(),
  imageId: Joi.number().integer().positive().required()
});
const productTypeParams = Joi.object({
  type: Joi.string()
    .valid(...PRODUCT_TYPES)
    .required()
});
const productFilterOptions = Joi.object({ type: Joi.string().valid(...PRODUCT_TYPES) });
const productSearchParams = Joi.object({
  searchTerm: Joi.string().trim().min(1).max(MAX_SEARCH_LENGTH).required()
});
const productFilters = Joi.object({
  category: categoryFilter,
  type: Joi.string().valid(...PRODUCT_TYPES),
  isRecommend: Joi.boolean(),
  inStock: Joi.boolean(),
  community_id: Joi.number().integer().positive(),
  limit: Joi.number().integer().min(1).max(MAX_PAGE_SIZE),
  offset: productOffset
});
const myProductFilters = Joi.object({
  category: categoryFilter,
  type: Joi.string().valid(...PRODUCT_TYPES),
  limit: Joi.number().integer().min(1).max(MAX_PAGE_SIZE),
  offset: productOffset
});
const searchFilters = Joi.object({
  category: categoryFilter,
  type: Joi.string().valid(...PRODUCT_TYPES),
  inStock: Joi.boolean(),
  limit: Joi.number().integer().min(1).max(MAX_PAGE_SIZE),
  offset: productOffset
});
const pageQuery = Joi.object({
  limit: Joi.number().integer().min(1).max(MAX_PAGE_SIZE),
  offset: productOffset
});
const productFields = {
  project_id: Joi.number().integer().positive().allow(null),
  title: Joi.string().trim().min(1).max(255),
  description: Joi.string().allow('', null),
  price: Joi.number().min(0),
  category: Joi.string().trim().min(1).max(MAX_CATEGORY_LENGTH),
  type: Joi.string().valid(...PRODUCT_TYPES),
  address: Joi.string().allow('', null),
  coordinate: Joi.string().allow('', null),
  stock_quantity: Joi.number().integer().min(0),
  isRecommend: Joi.boolean(),
  community_id: Joi.number().integer().positive().allow(null)
};
const createProductBody = Joi.object({
  ...productFields,
  title: productFields.title.required(),
  description: productFields.description.required(),
  price: Joi.number().positive().required(),
  category: productFields.category.required(),
  type: productFields.type.required()
});
const updateProductBody = Joi.object(productFields).min(1);

module.exports = {
  productIdParams,
  productImageParams,
  productTypeParams,
  productFilterOptions,
  productSearchParams,
  productFilters,
  myProductFilters,
  searchFilters,
  pageQuery,
  createProductBody,
  updateProductBody
};
