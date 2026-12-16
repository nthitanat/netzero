const express = require('express');
const GlocalProductController = require('../controllers/GlocalProductController');
const { asyncHandler } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const { catalogQuery, catalogProductParams } = require('../validators/glocalProductValidator');

const router = express.Router();

router.get(
  '/',
  validateRequest({ query: catalogQuery }),
  asyncHandler(GlocalProductController.listCatalogProducts)
);
router.get(
  '/:id',
  validateRequest({ params: catalogProductParams }),
  asyncHandler(GlocalProductController.getCatalogProduct)
);

module.exports = router;
