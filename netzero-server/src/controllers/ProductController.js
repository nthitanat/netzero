const ProductService = require('../services/ProductService');
const { sendSuccess } = require('../middleware/response');
const config = require('../config/env');
const { sendImage } = require('../middleware/imageResponse');
const { productImageUrl, serializeGlocalListing } = require('./productSerializer');
const { serializeCommunityRef } = require('./communitySerializer');

function fixedImageUrl(product, imageKind) {
  const image = product.images?.find((row) => row.role === imageKind);
  return !config.productImages.readsEnabled || image
    ? productImageUrl({ productId: product.productId, imageKind, version: image?.version })
    : null;
}

function serializeProduct(product) {
  return {
    id: product.productId,
    thumbnail_url: fixedImageUrl(product, 'thumbnail'),
    cover_url: fixedImageUrl(product, 'cover'),
    project_id: product.projectId,
    title: product.title,
    description: product.description,
    price: product.price,
    category: product.category,
    type: product.type,
    address: product.address,
    coordinate: product.coordinate,
    stock_quantity: product.stockQuantity,
    unassigned_stock_quantity: product.unassignedStockQuantity,
    isRecommend: product.isRecommended,
    created_at: product.createdAt,
    updated_at: product.updatedAt,
    user_id: product.ownerId,
    owner: product.owner,
    community_id: product.communityId ?? null,
    community: serializeCommunityRef(product.community),
    price_on_request: product.priceOnRequest ?? false,
    price_note_th: product.priceNoteTh ?? null,
    unit_th: product.unitTh ?? null,
    materials_th: product.materialsTh ?? null,
    certifications: product.certifications ?? []
  };
}

const NULLABLE_TEXT_FIELDS = new Set(['priceNoteTh', 'unitTh', 'materialsTh']);

function mapProductInput(body) {
  const fields = {
    project_id: 'projectId',
    title: 'title',
    description: 'description',
    price: 'price',
    category: 'category',
    type: 'type',
    address: 'address',
    coordinate: 'coordinate',
    stock_quantity: 'stockQuantity',
    isRecommend: 'isRecommended',
    community_id: 'communityId',
    price_on_request: 'priceOnRequest',
    price_note_th: 'priceNoteTh',
    unit_th: 'unitTh',
    materials_th: 'materialsTh',
    certifications: 'certifications'
  };
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([apiName]) => body[apiName] !== undefined)
      .map(([apiName, domainName]) => [
        domainName,
        NULLABLE_TEXT_FIELDS.has(domainName) && body[apiName] === '' ? null : body[apiName]
      ])
  );
}

function mapProductFilters(query) {
  return {
    category: query.category,
    type: query.type,
    isRecommended: query.isRecommend,
    inStock: query.inStock,
    communityId: query.community_id,
    limit: query.limit,
    offset: query.offset
  };
}

async function listProducts(req, res) {
  const products = await ProductService.listProducts(
    { filters: mapProductFilters(req.validated.query) },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Products retrieved successfully',
    data: products.map(serializeProduct),
    count: products.length,
    filters: req.validated.query
  });
}

async function getProductById(req, res) {
  const product = await ProductService.getProductById(
    { productId: req.validated.params.id },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Product retrieved successfully',
    data: serializeProduct(product)
  });
}

async function createProduct(req, res) {
  const product = await ProductService.createProduct(
    {
      actor: req.user,
      data: mapProductInput(req.validated.body)
    },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Product created successfully',
    data: serializeProduct(product),
    statusCode: 201
  });
}

async function updateProduct(req, res) {
  const product = await ProductService.updateProduct(
    {
      actor: req.user,
      productId: req.validated.params.id,
      updates: mapProductInput(req.validated.body)
    },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Product updated successfully',
    data: serializeProduct(product)
  });
}

async function deleteProduct(req, res) {
  await ProductService.deleteProduct(
    { actor: req.user, productId: req.validated.params.id },
    req.executionContext
  );
  return sendSuccess(res, { message: 'Product deleted successfully' });
}

async function getMyProducts(req, res) {
  const products = await ProductService.getMyProducts(
    {
      actor: req.user,
      filters: req.validated.query
    },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'User products retrieved successfully',
    data: products.map(serializeProduct),
    count: products.length
  });
}

async function searchProducts(req, res) {
  const searchTerm = req.validated.params.searchTerm;
  const products = await ProductService.searchProducts(
    {
      searchTerm,
      filters: req.validated.query
    },
    req.executionContext
  );
  return sendSuccess(res, {
    message: `Products matching '${searchTerm}' retrieved successfully`,
    data: products.map(serializeProduct),
    count: products.length,
    searchTerm
  });
}

async function getRecommendedProducts(req, res) {
  const products = await ProductService.getRecommendedProducts(
    { page: req.validated.query },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Recommended products retrieved successfully',
    data: products.map(serializeProduct),
    count: products.length
  });
}

async function getProductsByType(req, res) {
  const type = req.validated.params.type;
  const products = await ProductService.getProductsByType(
    { type, page: req.validated.query },
    req.executionContext
  );
  return sendSuccess(res, {
    message: `Products of type '${type}' retrieved successfully`,
    data: products.map(serializeProduct),
    count: products.length,
    type
  });
}

async function listProductFilterOptions(req, res) {
  const data = await ProductService.listProductFilterOptions(
    { type: req.validated.query.type },
    req.executionContext
  );
  return sendSuccess(res, { message: 'Product filter options retrieved successfully', data });
}

async function sendProductImage(req, res, next, imageKind) {
  res.setHeader('Cache-Control', 'no-store');
  const image = await ProductService.getProductImagePath(
    {
      productId: req.validated.params.id,
      imageKind,
      imageId: req.validated.params.imageId
    },
    req.executionContext
  );
  req.executionContext?.signal.throwIfAborted();
  return sendImage(res, next, { image, missingMessage: 'Product image file not found' });
}

async function getProductThumbnail(req, res, next) {
  return sendProductImage(req, res, next, 'thumbnail');
}

async function getProductCover(req, res, next) {
  return sendProductImage(req, res, next, 'cover');
}

async function getProductImages(req, res, next) {
  return sendProductImage(req, res, next, 'images');
}

async function listProductImages(req, res) {
  const productId = req.validated.params.id;
  const images = await ProductService.listProductImages({ productId }, req.executionContext);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Requested-With, Accept, Origin, Cache-Control'
  );
  return sendSuccess(res, {
    message: 'Product images metadata retrieved successfully',
    data: {
      productId,
      images: images.map((image) => ({
        ...image,
        url: productImageUrl({
          productId,
          imageKind: 'images',
          imageId: image.imageId,
          version: image.version
        })
      })),
      totalImages: images.length
    }
  });
}

// Runs before the multipart parser, so a refused upload stages nothing.
async function admitImageUpload(req, res, next) {
  await ProductService.authorizeProductImageUpload(
    { actor: req.user, productId: req.validated.params.id },
    req.executionContext
  );
  return next();
}

async function uploadProductImage(req, res, imageKind) {
  const productId = req.validated.params.id;
  const files = imageKind === 'images' ? req.files || [] : req.file ? [req.file] : [];
  const uploadedFiles = await ProductService.uploadProductImages(
    {
      actor: req.user,
      productId,
      files,
      imageKind
    },
    req.executionContext
  );
  const responseFiles = uploadedFiles.map((file) => ({
    filename: file.filename,
    path: file.relativePath,
    url: productImageUrl({ productId, imageKind, imageId: file.index, version: file.version }),
    size: file.size,
    mimetype: file.mimetype,
    ...(file.index !== undefined && { index: file.index })
  }));
  if (imageKind === 'images') {
    return sendSuccess(res, {
      message: 'Product images uploaded successfully',
      data: { productId, files: responseFiles, totalFiles: responseFiles.length }
    });
  }
  return sendSuccess(res, {
    message:
      imageKind === 'thumbnail'
        ? 'Product thumbnail uploaded successfully'
        : 'Product cover uploaded successfully',
    data: { productId, ...responseFiles[0] }
  });
}

async function uploadProductThumbnail(req, res) {
  return uploadProductImage(req, res, 'thumbnail');
}

async function uploadProductCover(req, res) {
  return uploadProductImage(req, res, 'cover');
}

async function uploadProductImages(req, res) {
  return uploadProductImage(req, res, 'images');
}

const GLOCAL_LISTING_TEXT_FIELDS = Object.freeze([
  'titleEn',
  'descriptionEn',
  'priceNoteEn',
  'unitEn',
  'materialsEn'
]);

// isPinned stays absent when the request omits it, so the service keeps the stored pin.
function mapGlocalListingInput(body) {
  const listing = { isPublished: body.isPublished };
  if (body.isPinned !== undefined) listing.isPinned = body.isPinned;
  for (const field of GLOCAL_LISTING_TEXT_FIELDS) {
    listing[field] = body[field] === '' ? null : body[field];
  }
  return listing;
}

async function getProductGlocalListing(req, res) {
  const listing = await ProductService.getProductGlocalListing(
    { actor: req.user, productId: req.validated.params.id },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Glocal listing retrieved successfully',
    data: serializeGlocalListing(listing)
  });
}

async function saveProductGlocalListing(req, res) {
  const listing = await ProductService.saveProductGlocalListing(
    {
      actor: req.user,
      productId: req.validated.params.id,
      listing: mapGlocalListingInput(req.validated.body)
    },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Glocal listing saved successfully',
    data: serializeGlocalListing(listing)
  });
}

module.exports = {
  listProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
  getMyProducts,
  searchProducts,
  getRecommendedProducts,
  getProductsByType,
  listProductFilterOptions,
  getProductThumbnail,
  getProductCover,
  listProductImages,
  getProductImages,
  admitImageUpload,
  uploadProductThumbnail,
  uploadProductCover,
  uploadProductImages,
  getProductGlocalListing,
  saveProductGlocalListing
};
