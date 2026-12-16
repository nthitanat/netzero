const config = require('../config/env');
const ProductGlocalListing = require('../models/ProductGlocalListing');
const ProductImage = require('../models/ProductImage');
const { withDatabaseRead } = require('../config/database');
const { applicationError } = require('../errors/applicationError');

const DEFAULT_PAGE_SIZE = config.pagination.defaultPageSize;
const MAX_PAGE_SIZE = config.pagination.maxPageSize;

// The cover (or the thumbnail when there is no cover), then gallery images in display order.
// A thumbnail is a small copy of the cover, so listing both would repeat the picture.
function orderCatalogImages(images) {
  const lead =
    images.find((image) => image.role === 'cover') ??
    images.find((image) => image.role === 'thumbnail');
  const gallery = images
    .filter((image) => image.role === 'gallery')
    .sort(
      (left, right) =>
        (left.displayPosition ?? 0) - (right.displayPosition ?? 0) ||
        (left.imageId ?? 0) - (right.imageId ?? 0)
    );
  return [...(lead ? [lead] : []), ...gallery];
}

async function attachCatalogImages(rows, { tx }) {
  if (rows.length === 0) return rows;
  const images = await ProductImage.findForProducts(
    rows.map((row) => row.product.productId),
    { tx }
  );
  return rows.map((row) => ({
    ...row,
    images: orderCatalogImages(images.filter((image) => image.productId === row.product.productId))
  }));
}

async function listCatalogProducts({ filters }, context) {
  const { limit, offset, ...criteria } = filters;
  return withDatabaseRead(async (tx) => {
    const rows = await ProductGlocalListing.findPublished(
      {
        ...criteria,
        limit: Math.min(limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
        offset: offset ?? 0
      },
      { tx }
    );
    return attachCatalogImages(rows, { tx });
  }, context);
}

async function getCatalogProduct({ productId }, context) {
  return withDatabaseRead(async (tx) => {
    const row = await ProductGlocalListing.findPublishedById(productId, { tx });
    if (!row) throw applicationError('NOT_FOUND', 'Product not found');
    return (await attachCatalogImages([row], { tx }))[0];
  }, context);
}

module.exports = { orderCatalogImages, listCatalogProducts, getCatalogProduct };
