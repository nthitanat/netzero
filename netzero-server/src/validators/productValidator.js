const Joi = require('joi');
const config = require('../config/env');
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
  type: productFields.type.required(),
  // A free (willing) product has no price to ask for.
  price_on_request: Joi.when('type', {
    is: 'willing',
    then: Joi.boolean().invalid(true).messages({
      'any.invalid': 'A free (willing) product cannot be price on request'
    }),
    otherwise: productFields.price_on_request
  })
});
const updateProductBody = Joi.object(productFields).min(1);
const optionalText = (max) => Joi.string().trim().max(max).allow('', null).default(null);
// The listing keys an old client still sends. They are refused, not stripped: stripping them
// would let the whole-listing save clear the English unit, note and materials.
const LEGACY_LISTING_KEYS = Object.freeze([
  'category',
  'unit',
  'priceOnRequest',
  'priceNote',
  'materials',
  'certifications'
]);
const legacyListingFields = Object.fromEntries(
  LEGACY_LISTING_KEYS.map((key) => [key, Joi.any().forbidden()])
);
// isPinned has no default: the service tells an omitted pin from a sent one.
const glocalListingBody = Joi.object({
  ...legacyListingFields,
  isPublished: Joi.boolean().default(false),
  isPinned: Joi.boolean(),
  titleEn: optionalText(255),
  descriptionEn: optionalText(5000),
  priceNoteEn: optionalText(255),
  unitEn: optionalText(100),
  materialsEn: optionalText(5000)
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
