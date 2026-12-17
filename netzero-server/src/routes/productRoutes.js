const express = require('express');
const ProductController = require('../controllers/ProductController');
const { authenticateToken } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const { createImageUpload } = require('../middleware/imageUpload');
const {
  productUploadAdmission,
  productUploadQuota
} = require('../middleware/productUploadAdmission');
const { privateNoStore } = require('../middleware/cacheControl');
const {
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
  updateProductBody,
  glocalListingBody
} = require('../validators/productValidator');

const router = express.Router();

function imageOptions(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Requested-With, Accept, Origin, Cache-Control'
  );
  return res.sendStatus(200);
}

router.get(
  '/',
  validateRequest({ query: productFilters }),
  asyncHandler(ProductController.listProducts)
);
router.get(
  '/type/:type',
  validateRequest({ params: productTypeParams, query: pageQuery }),
  asyncHandler(ProductController.getProductsByType)
);
router.get(
  '/recommended',
  validateRequest({ query: pageQuery }),
  asyncHandler(ProductController.getRecommendedProducts)
);
router.get(
  '/filter-options',
  validateRequest({ query: productFilterOptions }),
  asyncHandler(ProductController.listProductFilterOptions)
);
router.get(
  '/search/:searchTerm',
  validateRequest({ params: productSearchParams, query: searchFilters }),
  asyncHandler(ProductController.searchProducts)
);
router.get(
  '/my',
  privateNoStore,
  authenticateToken,
  validateRequest({ query: myProductFilters }),
  asyncHandler(ProductController.getMyProducts)
);
router.get(
  '/:id/thumbnail',
  privateNoStore,
  validateRequest({ params: productIdParams }),
  asyncHandler(ProductController.getProductThumbnail)
);
router.options('/:id/thumbnail', imageOptions);
router.get(
  '/:id/cover',
  privateNoStore,
  validateRequest({ params: productIdParams }),
  asyncHandler(ProductController.getProductCover)
);
router.options('/:id/cover', imageOptions);
router.get(
  '/:id/images/:imageId',
  privateNoStore,
  validateRequest({ params: productImageParams }),
  asyncHandler(ProductController.getProductImages)
);
router.options('/:id/images/:imageId', imageOptions);
router.get(
  '/:id/images',
  privateNoStore,
  validateRequest({ params: productIdParams }),
  asyncHandler(ProductController.listProductImages)
);
router.options('/:id/images', imageOptions);
router.get(
  '/:id',
  validateRequest({ params: productIdParams }),
  asyncHandler(ProductController.getProductById)
);
router.post(
  '/',
  privateNoStore,
  authenticateToken,
  validateRequest({ body: createProductBody }),
  asyncHandler(ProductController.createProduct)
);
router.put(
  '/:id',
  privateNoStore,
  authenticateToken,
  validateRequest({ params: productIdParams, body: updateProductBody }),
  asyncHandler(ProductController.updateProduct)
);
router.get(
  '/:id/glocal-listing',
  privateNoStore,
  authenticateToken,
  validateRequest({ params: productIdParams }),
  asyncHandler(ProductController.getProductGlocalListing)
);
router.put(
  '/:id/glocal-listing',
  privateNoStore,
  authenticateToken,
  validateRequest({ params: productIdParams, body: glocalListingBody }),
  asyncHandler(ProductController.saveProductGlocalListing)
);
router.delete(
  '/:id',
  privateNoStore,
  authenticateToken,
  validateRequest({ params: productIdParams }),
  asyncHandler(ProductController.deleteProduct)
);
const uploadAccess = [
  privateNoStore,
  authenticateToken,
  productUploadQuota,
  validateRequest({ params: productIdParams }),
  productUploadAdmission
];
router.post(
  '/:id/upload/thumbnail',
  ...uploadAccess,
  createImageUpload({
    field: 'thumbnail',
    maxCount: 1,
    handler: ProductController.uploadProductThumbnail
  })
);
router.post(
  '/:id/upload/cover',
  ...uploadAccess,
  createImageUpload({ field: 'cover', maxCount: 1, handler: ProductController.uploadProductCover })
);
router.post(
  '/:id/upload/images',
  ...uploadAccess,
  createImageUpload({
    field: 'images',
    maxCount: 10,
    handler: ProductController.uploadProductImages
  })
);

module.exports = router;
