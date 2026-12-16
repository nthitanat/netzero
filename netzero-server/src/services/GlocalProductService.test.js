jest.mock('../models/ProductGlocalListing', () => ({
  findPublished: jest.fn(),
  findPublishedById: jest.fn()
}));
jest.mock('../models/ProductImage', () => ({ findForProducts: jest.fn() }));
jest.mock('../config/database', () => ({ withDatabaseRead: jest.fn() }));

const ProductGlocalListing = require('../models/ProductGlocalListing');
const ProductImage = require('../models/ProductImage');
const { withDatabaseRead } = require('../config/database');
const Service = require('./GlocalProductService');

const tx = { execute: jest.fn() };
const row = (productId) => ({ product: { productId }, listing: {}, community: null });

beforeEach(() => {
  jest.clearAllMocks();
  withDatabaseRead.mockImplementation((operation) => operation(tx));
  ProductImage.findForProducts.mockResolvedValue([]);
});

test('orderCatalogImages puts the cover first and skips the thumbnail when a cover exists', () => {
  const images = [
    { role: 'gallery', imageId: 2, displayPosition: 2 },
    { role: 'thumbnail', imageId: null, displayPosition: null },
    { role: 'gallery', imageId: 1, displayPosition: 1 },
    { role: 'cover', imageId: null, displayPosition: null }
  ];
  expect(
    Service.orderCatalogImages(images).map((image) => image.role + (image.imageId ?? ''))
  ).toEqual(['cover', 'gallery1', 'gallery2']);
});

test('orderCatalogImages falls back to the thumbnail without a cover', () => {
  const images = [
    { role: 'gallery', imageId: 1, displayPosition: 1 },
    { role: 'thumbnail', imageId: null, displayPosition: null }
  ];
  expect(Service.orderCatalogImages(images).map((image) => image.role)).toEqual([
    'thumbnail',
    'gallery'
  ]);
});

test('listCatalogProducts fetches images in one batch and bounds the page', async () => {
  ProductGlocalListing.findPublished.mockResolvedValue([row(1), row(2)]);
  ProductImage.findForProducts.mockResolvedValue([
    { productId: 2, role: 'cover', imageId: null, displayPosition: null }
  ]);
  const rows = await Service.listCatalogProducts({
    filters: { limit: 500, glocalCategory: 'fruit' }
  });
  expect(ProductGlocalListing.findPublished).toHaveBeenCalledWith(
    { glocalCategory: 'fruit', limit: 100, offset: 0 },
    { tx }
  );
  expect(ProductImage.findForProducts).toHaveBeenCalledTimes(1);
  expect(ProductImage.findForProducts).toHaveBeenCalledWith([1, 2], { tx });
  expect(rows.map((item) => item.images.length)).toEqual([0, 1]);
});

test('an unpublished or unknown product is not found', async () => {
  ProductGlocalListing.findPublishedById.mockResolvedValue(null);
  await expect(Service.getCatalogProduct({ productId: 9 })).rejects.toMatchObject({
    code: 'NOT_FOUND',
    message: 'Product not found'
  });
});
