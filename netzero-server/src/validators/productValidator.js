const Joi = require('joi');
const config = require('../config/env');
const { GLOCAL_CATEGORIES } = require('../utils/glocalCatalog');
const { imageVersionQuery } = require('../utils/imageVersionQuery');
const { PRODUCT_CATEGORIES } = require('../utils/productCategories');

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
  category: Joi.string().valid(...PRODUCT_CATEGORIES),
  type: Joi.string().valid(...PRODUCT_TYPES),
  address: Joi.string().allow('', null),
  coordinate: Joi.string().allow('', null),
  stock_quantity: Joi.number().integer().min(0),
  isRecommend: Joi.boolean(),
  community_id: Joi.number().integer().positive().allow(null),
  price_on_request: Joi.boolean(),
  price_note_th: Joi.string().trim().max(255).allow('', null),
  unit_th: Joi.string().trim().max(100).allow('', null),
  materials_th: Joi.string().trim().max(5000).allow('', null),
  certifications: Joi.array().max(20).items(Joi.string().trim().min(1).max(100))
};
const createProductBody = Joi.object({
  ...productFields,
  title: productFields.title.required(),
  description: productFields.description.required(),
  price: Joi.when('price_on_request', {
    is: true,
    then: Joi.number().valid(0).required(),
    otherwise: Joi.when('type', {
      is: 'willing',
      then: Joi.number().min(0).required(),
      otherwise: Joi.number().positive().required()
    })
  }),
  category: productFields.category.required(),
  type: productFields.type.required()
});
const updateProductBody = Joi.object(productFields).min(1);
const optionalText = (max) => Joi.string().trim().max(max).allow('', null).default(null);
const bilingualText = (max) =>
  Joi.object({ th: optionalText(max), en: optionalText(max) }).default({ th: null, en: null });
const glocalListingBody = Joi.object({
  isPublished: Joi.boolean().default(false),
  isPinned: Joi.boolean().default(false),
  titleEn: optionalText(255),
  descriptionEn: optionalText(5000),
  category: Joi.string()
    .valid(...GLOCAL_CATEGORIES)
    .required(),
  unit: optionalText(100),
  priceOnRequest: Joi.boolean().default(false),
  priceNote: bilingualText(255),
  materials: bilingualText(5000),
  certifications: Joi.array().max(20).items(Joi.string().trim().min(1).max(100)).default([])
});

module.exports = {
  productIdParams,
  productImageParams,
  imageVersionQuery,
  productTypeParams,
  productFilterOptions,
  productSearchParams,
  productFilters,
  myProductFilters,
  searchFilters,
  pageQuery,
  createProductBody,
  updateProductBody,
  glocalListingBody
};
