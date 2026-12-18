process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://api.example.test';

jest.mock('../middleware/auth', () => ({
  authenticateToken: (req, res, next) => {
    req.user = { userId: 7, role: 'user' };
    next();
  }
}));
jest.mock('../services/ProductService', () => ({
  createProduct: jest.fn(),
  getProductById: jest.fn(),
  listProducts: jest.fn(),
  getProductImagePath: jest.fn(),
  listProductImages: jest.fn(),
  authorizeProductImageUpload: jest.fn(),
  searchProducts: jest.fn(),
  listProductFilterOptions: jest.fn(),
  getProductGlocalListing: jest.fn(),
  saveProductGlocalListing: jest.fn()
}));

const path = require('path');
const express = require('express');
const request = require('supertest');
const ProductService = require('../services/ProductService');
const productRoutes = require('./productRoutes');
const { errorHandler } = require('../middleware/errorHandler');

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use('/api/v1/products', productRoutes);
app.use(errorHandler);

const product = {
  productId: 2,
  projectId: null,
  title: 'Item',
  description: 'Description',
  price: '10.00',
  category: 'other',
  type: 'market',
  address: null,
  coordinate: null,
  stockQuantity: 5,
  unassignedStockQuantity: 5,
  isRecommended: false,
  createdAt: '2026-09-24',
  updatedAt: '2026-09-24',
  ownerId: 7,
  owner: { firstName: 'A', lastName: 'B', email: 'a@example.com' },
  images: [{ role: 'thumbnail' }, { role: 'cover' }]
};

beforeEach(() => jest.clearAllMocks());

test('create maps legacy fields into service input and response', async () => {
  ProductService.createProduct.mockResolvedValue(product);
  const response = await request(app).post('/api/v1/products').send({
    title: 'Item',
    description: 'Description',
    price: 10,
    category: 'other',
    type: 'market',
    stock_quantity: 5
  });
  expect(response.status).toBe(201);
  expect(response.body.data).toMatchObject({
    id: 2,
    stock_quantity: 5,
    unassigned_stock_quantity: 5,
    user_id: 7
  });
  expect(ProductService.createProduct).toHaveBeenCalledWith(
    {
      actor: { userId: 7, role: 'user' },
      data: expect.objectContaining({ stockQuantity: 5, price: 10 })
    },
    undefined
  );
});

const createBody = (overrides) => ({
  title: 'Item',
  description: 'Description',
  price: 10,
  category: 'other',
  type: 'market',
  ...overrides
});

test('create accepts a free willing product at price 0', async () => {
  ProductService.createProduct.mockResolvedValue({ ...product, type: 'willing', price: '0.00' });
  const response = await request(app)
    .post('/api/v1/products')
    .send(createBody({ type: 'willing', price: 0 }));
  expect(response.status).toBe(201);
  expect(ProductService.createProduct).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ type: 'willing', price: 0 })
    }),
    undefined
  );
});

test('create refuses price 0 for market and barter', async () => {
  for (const type of ['market', 'barter']) {
    const response = await request(app)
      .post('/api/v1/products')
      .send(createBody({ type, price: 0 }));
    expect(response.status).toBe(400);
  }
  expect(ProductService.createProduct).not.toHaveBeenCalled();
});

test('create refuses a negative price for willing', async () => {
  const response = await request(app)
    .post('/api/v1/products')
    .send(createBody({ type: 'willing', price: -1 }));
  expect(response.status).toBe(400);
  expect(ProductService.createProduct).not.toHaveBeenCalled();
});

const priceOnRequestBody = (overrides) =>
  createBody({
    category: 'herb',
    price_on_request: true,
    price: 0,
    price_note_th: 'สอบถาม',
    unit_th: 'กิโลกรัม',
    materials_th: 'ขิง',
    certifications: [' Organic Thailand '],
    ...overrides
  });

test('create accepts the new fields and returns them', async () => {
  ProductService.createProduct.mockResolvedValue({
    ...product,
    category: 'herb',
    price: '0.00',
    priceOnRequest: true,
    priceNoteTh: 'สอบถาม',
    unitTh: 'กิโลกรัม',
    materialsTh: 'ขิง',
    certifications: ['Organic Thailand']
  });
  const response = await request(app).post('/api/v1/products').send(priceOnRequestBody());
  expect(response.status).toBe(201);
  expect(ProductService.createProduct.mock.calls[0][0].data).toMatchObject({
    category: 'herb',
    priceOnRequest: true,
    price: 0,
    priceNoteTh: 'สอบถาม',
    unitTh: 'กิโลกรัม',
    materialsTh: 'ขิง',
    certifications: ['Organic Thailand']
  });
  expect(response.body.data).toMatchObject({
    category: 'herb',
    price_on_request: true,
    price_note_th: 'สอบถาม',
    unit_th: 'กิโลกรัม',
    materials_th: 'ขิง',
    certifications: ['Organic Thailand']
  });
});

test('a product row without the new values serializes safe defaults', async () => {
  ProductService.getProductById.mockResolvedValue(product);
  const response = await request(app).get('/api/v1/products/2');
  expect(response.body.data).toMatchObject({
    price_on_request: false,
    price_note_th: null,
    unit_th: null,
    materials_th: null,
    certifications: []
  });
});

test('create refuses a category outside the 7 codes', async () => {
  const response = await request(app)
    .post('/api/v1/products')
    .send(createBody({ category: 'ผักผลไม้' }));
  expect(response.status).toBe(400);
  expect(ProductService.createProduct).not.toHaveBeenCalled();
});

test('update refuses a category outside the 7 codes', async () => {
  const response = await request(app).put('/api/v1/products/2').send({ category: 'vegetable' });
  expect(response.status).toBe(400);
});

test('price on request needs price 0', async () => {
  const response = await request(app)
    .post('/api/v1/products')
    .send(priceOnRequestBody({ price: 50 }));
  expect(response.status).toBe(400);
  expect(ProductService.createProduct).not.toHaveBeenCalled();
});

test('create refuses a free willing product with price on request', async () => {
  const response = await request(app)
    .post('/api/v1/products')
    .send(priceOnRequestBody({ type: 'willing' }));
  expect(response.status).toBe(400);
  expect(ProductService.createProduct).not.toHaveBeenCalled();
});

test('create accepts a free willing product with price on request off', async () => {
  ProductService.createProduct.mockResolvedValue({ ...product, type: 'willing', price: '0.00' });
  const response = await request(app)
    .post('/api/v1/products')
    .send(priceOnRequestBody({ type: 'willing', price_on_request: false }));
  expect(response.status).toBe(201);
});

test('create refuses invalid certifications and over-long notes', async () => {
  for (const overrides of [
    { certifications: Array.from({ length: 21 }, (_, index) => `c${index}`) },
    { certifications: ['   '] },
    { certifications: ['x'.repeat(101)] },
    { price_note_th: 'x'.repeat(256) },
    { unit_th: 'x'.repeat(101) },
    { materials_th: 'x'.repeat(5001) }
  ]) {
    const response = await request(app)
      .post('/api/v1/products')
      .send(priceOnRequestBody(overrides));
    expect(response.status).toBe(400);
  }
  expect(ProductService.createProduct).not.toHaveBeenCalled();
});

test('empty Thai text is stored as null', async () => {
  ProductService.createProduct.mockResolvedValue(product);
  const response = await request(app)
    .post('/api/v1/products')
    .send(createBody({ price_note_th: '', unit_th: '  ', materials_th: null }));
  expect(response.status).toBe(201);
  expect(ProductService.createProduct.mock.calls[0][0].data).toMatchObject({
    priceNoteTh: null,
    unitTh: null,
    materialsTh: null
  });
});

test('an unknown category filter returns no products', async () => {
  ProductService.listProducts.mockResolvedValue([]);
  const response = await request(app).get(
    '/api/v1/products?category=' + encodeURIComponent('ผักผลไม้')
  );
  expect(response.status).toBe(200);
  expect(response.body.data).toEqual([]);
  expect(ProductService.listProducts.mock.calls[0][0].filters.category).toBe('ผักผลไม้');
});

test('filter-options returns codes', async () => {
  ProductService.listProductFilterOptions.mockResolvedValue({
    categories: ['fruit-vegetable', 'herb'],
    hasMoreCategories: false,
    regions: []
  });
  const response = await request(app).get('/api/v1/products/filter-options');
  expect(response.status).toBe(200);
  expect(response.body.data.categories).toEqual(['fruit-vegetable', 'herb']);
});

test('absent product images have null URLs', async () => {
  ProductService.getProductById.mockResolvedValue({ ...product, images: [] });
  const response = await request(app).get('/api/v1/products/2');
  expect(response.body.data).toMatchObject({ thumbnail_url: null, cover_url: null });
});

test('a single product image leaves the other fixed URL null', async () => {
  ProductService.getProductById.mockResolvedValue({ ...product, images: [{ role: 'thumbnail' }] });
  const response = await request(app).get('/api/v1/products/2');
  expect(response.body.data.thumbnail_url).toContain('/products/2/thumbnail');
  expect(response.body.data.cover_url).toBeNull();
});

test('gallery metadata keeps public image numbers and display order', async () => {
  ProductService.listProductImages.mockResolvedValue([
    { imageId: 9, displayPosition: 1, filename: 'image_9.png', exists: true },
    { imageId: 3, displayPosition: 2, filename: 'image_3.jpg', exists: true }
  ]);
  const response = await request(app)
    .get('/api/v1/products/2/images')
    .set('Host', 'api.example.test');
  expect(response.body.data.images.map((image) => image.url)).toEqual([
    'https://api.example.test/api/v1/products/2/images/9',
    'https://api.example.test/api/v1/products/2/images/3'
  ]);
  expect(response.body.data.totalImages).toBe(2);
});

test('invalid product ID is rejected before service execution', async () => {
  const response = await request(app).get('/api/v1/products/invalid');
  expect(response.status).toBe(400);
  expect(ProductService.getProductById).not.toHaveBeenCalled();
});

test('list and detail image links reach the matching product image routes', async () => {
  ProductService.listProducts.mockResolvedValue([product]);
  ProductService.getProductById.mockResolvedValue(product);
  ProductService.getProductImagePath.mockResolvedValue({
    filePath: path.resolve(
      __dirname,
      '../../../netzero-client/public/assets/images/events/event-1/poster.png'
    ),
    mimetype: 'image/png'
  });

  for (const endpoint of ['/api/v1/products', '/api/v1/products/2']) {
    const response = await request(app)
      .get(endpoint)
      .set('Host', 'inject.example.test')
      .set('X-Forwarded-Proto', 'http');
    expect(response.status).toBe(200);
    const data = Array.isArray(response.body.data) ? response.body.data[0] : response.body.data;
    expect(data).toMatchObject({
      id: 2,
      thumbnail_url: 'https://api.example.test/api/v1/products/2/thumbnail',
      cover_url: 'https://api.example.test/api/v1/products/2/cover'
    });
    for (const [field, imageKind] of [
      ['thumbnail_url', 'thumbnail'],
      ['cover_url', 'cover']
    ]) {
      const imageResponse = await request(app).get(new URL(data[field]).pathname);
      expect(imageResponse.status).toBe(200);
      expect(imageResponse.headers['content-type']).toMatch(/^image\/png/);
      expect(ProductService.getProductImagePath).toHaveBeenCalledWith(
        {
          productId: 2,
          imageKind,
          imageId: undefined
        },
        undefined
      );
    }
  }
});

test('a missing image responds with private JSON and no binary metadata', async () => {
  ProductService.getProductImagePath.mockResolvedValue({
    filePath: '/nonexistent/private-folder/thumbnail.jpg',
    mimetype: 'image/jpeg'
  });
  const response = await request(app).get('/api/v1/products/2/thumbnail');
  expect(response.status).toBe(404);
  expect(response.body.message).toBe('Product image file not found');
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['content-type']).toMatch(/^application\/json/);
  expect(response.headers['accept-ranges']).toBeUndefined();
});

test('rejects an oversized search term before invoking the service', async () => {
  ProductService.searchProducts.mockResolvedValue([]);
  const response = await request(app).get(
    '/api/v1/products/search/' + encodeURIComponent('ก'.repeat(256))
  );
  expect(response.status).toBe(400);
  expect(ProductService.searchProducts).not.toHaveBeenCalled();
});

test('stored ownership denial happens before the uploader processes an invalid multipart body', async () => {
  const { applicationError } = require('../errors/applicationError');
  ProductService.authorizeProductImageUpload.mockRejectedValue(
    applicationError('FORBIDDEN', 'Product not found or access denied')
  );
  const response = await request(app)
    .post('/api/v1/products/2/upload/thumbnail')
    .attach('invalidField', Buffer.from('unexpected field'), 'test.png');
  expect(response.status).toBe(403);
});

test('upload admission runs before parsing', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const config = require('../config/env');
  const { getStagingRoot } = require('../config/uploadRoot');
  const { applicationError } = require('../errors/applicationError');
  // A temporary root: the test must never touch the real ./files tree.
  const originalUploadDir = config.upload.dir;
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'netzero-product-routes-'));
  config.upload.dir = temporaryRoot;
  try {
    const staged = () =>
      fs.existsSync(getStagingRoot()) ? fs.readdirSync(getStagingRoot()).length : 0;
    expect(getStagingRoot().startsWith(temporaryRoot)).toBe(true);
    const before = staged();
    ProductService.authorizeProductImageUpload.mockRejectedValue(
      applicationError('EXTERNAL', 'Product image uploads are paused for image metadata migration')
    );
    const response = await request(app)
      .post('/api/v1/products/2/upload/images')
      .attach('images', Buffer.from('not parsed'), { filename: 'a.png', contentType: 'image/png' });
    expect(response.status).toBe(503);
    expect(ProductService.authorizeProductImageUpload).toHaveBeenCalledWith(
      { actor: expect.objectContaining({ userId: 7 }), productId: 2 },
      undefined
    );
    expect(staged()).toBe(before);
    expect(fs.readdirSync(temporaryRoot)).toEqual([]);
  } finally {
    config.upload.dir = originalUploadDir;
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test('upload quota is shared', async () => {
  const { applicationError } = require('../errors/applicationError');
  let isolatedApp;
  let isolatedService;
  jest.isolateModules(() => {
    isolatedService = require('../services/ProductService');
    const isolatedRoutes = require('./productRoutes');
    const { errorHandler: isolatedErrors } = require('../middleware/errorHandler');
    isolatedApp = express();
    isolatedApp.set('trust proxy', 1);
    isolatedApp.use('/api/v1/products', isolatedRoutes);
    isolatedApp.use(isolatedErrors);
  });
  isolatedService.authorizeProductImageUpload.mockRejectedValue(
    applicationError('FORBIDDEN', 'Product not found or access denied')
  );
  const targets = ['thumbnail', 'cover', 'images'];
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const response = await request(isolatedApp).post(
      '/api/v1/products/2/upload/' + targets[attempt % 3]
    );
    expect(response.status).toBe(403);
  }
  const limited = await request(isolatedApp).post('/api/v1/products/2/upload/cover');
  expect(limited.status).toBe(429);
  expect(isolatedService.authorizeProductImageUpload).toHaveBeenCalledTimes(12);
});

test('image routes accept the version query and reject a malformed one', async () => {
  ProductService.getProductImagePath.mockResolvedValue({
    filePath: path.resolve(
      __dirname,
      '../../../netzero-client/public/assets/images/events/event-1/poster.png'
    ),
    mimetype: 'image/png'
  });
  const versioned = await request(app).get('/api/v1/products/2/cover?v=3');
  expect(versioned.status).toBe(200);
  expect(ProductService.getProductImagePath).toHaveBeenCalledWith(
    expect.objectContaining({ productId: 2, imageKind: 'cover' }),
    undefined
  );
  const gallery = await request(app).get('/api/v1/products/2/images/4?v=1');
  expect(gallery.status).toBe(200);
  expect((await request(app).get('/api/v1/products/2/cover?v=abc')).status).toBe(400);
  expect((await request(app).options('/api/v1/products/2/cover')).status).toBe(200);
});

test('category options use the selected product type and expose only facet fields', async () => {
  ProductService.listProductFilterOptions.mockResolvedValue({
    categories: ['Fixture'],
    hasMoreCategories: false,
    regions: []
  });
  const response = await request(app).get('/api/v1/products/filter-options?type=market');
  expect(response.status).toBe(200);
  expect(response.body.data).toEqual({
    categories: ['Fixture'],
    hasMoreCategories: false,
    regions: []
  });
  expect(ProductService.listProductFilterOptions).toHaveBeenCalledWith(
    { type: 'market' },
    undefined
  );
});

const communityProduct = {
  ...product,
  communityId: 3,
  community: {
    communityId: 3,
    slug: 'hmong-nan-khun-sathan',
    nameTh: 'ชุมชนชาวม้งน่าน บ้านขุนสถาน',
    nameEn: 'Hmong Community of Nan, Ban Khun Sathan'
  }
};

test('product responses carry community_id and community', async () => {
  ProductService.getProductById.mockResolvedValue(communityProduct);
  const response = await request(app).get('/api/v1/products/2');
  expect(response.status).toBe(200);
  expect(response.body.data.community_id).toBe(3);
  expect(response.body.data.community).toEqual({
    id: 3,
    slug: 'hmong-nan-khun-sathan',
    name_th: 'ชุมชนชาวม้งน่าน บ้านขุนสถาน',
    name_en: 'Hmong Community of Nan, Ban Khun Sathan'
  });
});

test('a product without a community has null community fields', async () => {
  ProductService.getProductById.mockResolvedValue({
    ...product,
    communityId: null,
    community: null
  });
  const response = await request(app).get('/api/v1/products/2');
  expect(response.body.data.community_id).toBeNull();
  expect(response.body.data.community).toBeNull();
});

test('create passes community_id to the service as communityId', async () => {
  ProductService.createProduct.mockResolvedValue(communityProduct);
  const response = await request(app).post('/api/v1/products').send({
    title: 'Item',
    description: 'Description',
    price: 10,
    category: 'other',
    type: 'market',
    community_id: 3
  });
  expect(response.status).toBe(201);
  expect(ProductService.createProduct.mock.calls[0][0].data.communityId).toBe(3);
});

test('the list accepts a community_id filter', async () => {
  ProductService.listProducts.mockResolvedValue([]);
  const response = await request(app).get('/api/v1/products?community_id=3');
  expect(response.status).toBe(200);
  expect(ProductService.listProducts.mock.calls[0][0].filters.communityId).toBe(3);
});

const storedListing = {
  productId: 2,
  isPublished: true,
  isPinned: false,
  titleEn: 'Pumpkin shoots',
  descriptionEn: null,
  priceNoteEn: null,
  unitEn: '100g bundle',
  materialsEn: null,
  createdAt: '2026-12-18',
  updatedAt: '2026-12-18'
};

const listingResponse = {
  productId: 2,
  isPublished: true,
  isPinned: false,
  titleEn: 'Pumpkin shoots',
  descriptionEn: null,
  priceNoteEn: null,
  unitEn: '100g bundle',
  materialsEn: null
};

test('the Glocal listing is private camelCase JSON', async () => {
  ProductService.getProductGlocalListing.mockResolvedValue(storedListing);
  const response = await request(app).get('/api/v1/products/2/glocal-listing');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body.data).toEqual(listingResponse);
});

test('a missing Glocal listing returns null data', async () => {
  ProductService.getProductGlocalListing.mockResolvedValue(null);
  const response = await request(app).get('/api/v1/products/2/glocal-listing');
  expect(response.status).toBe(200);
  expect(response.body.data).toBeNull();
});

test('an empty listing body publishes nothing and leaves isPinned unset', async () => {
  ProductService.saveProductGlocalListing.mockResolvedValue(storedListing);
  const response = await request(app).put('/api/v1/products/2/glocal-listing').send({});
  expect(response.status).toBe(200);
  expect(ProductService.saveProductGlocalListing.mock.calls[0][0].listing).toEqual({
    isPublished: false,
    titleEn: null,
    descriptionEn: null,
    priceNoteEn: null,
    unitEn: null,
    materialsEn: null
  });
});

test('listing save stores only listing fields', async () => {
  ProductService.saveProductGlocalListing.mockResolvedValue(storedListing);
  const saved = await request(app)
    .put('/api/v1/products/2/glocal-listing')
    .send({
      isPublished: true,
      isPinned: true,
      titleEn: ' Pumpkin shoots ',
      descriptionEn: '',
      priceNoteEn: 'Ask',
      unitEn: '100g bundle',
      materialsEn: '   ',
      glocalCategory: 'herb',
      productId: 9
    });
  expect(saved.status).toBe(200);
  expect(ProductService.saveProductGlocalListing.mock.calls[0][0]).toEqual({
    actor: { userId: 7, role: 'user' },
    productId: 2,
    listing: {
      isPublished: true,
      isPinned: true,
      titleEn: 'Pumpkin shoots',
      descriptionEn: null,
      priceNoteEn: 'Ask',
      unitEn: '100g bundle',
      materialsEn: null
    }
  });
  expect(saved.body.data).toEqual(listingResponse);
  for (const key of ['category', 'certifications', 'unit', 'priceOnRequest', 'priceNote']) {
    expect(Object.keys(saved.body.data)).not.toContain(key);
  }
});

const LEGACY_LISTING_KEYS = {
  category: 'herb',
  unit: 'old',
  priceOnRequest: true,
  priceNote: { th: 'สอบถาม', en: 'Ask' },
  materials: { th: 'ผ้า', en: 'Cloth' },
  certifications: ['Organic']
};

test.each(Object.entries(LEGACY_LISTING_KEYS))(
  'a listing body carrying the old key %s is refused',
  async (key, value) => {
    const response = await request(app)
      .put('/api/v1/products/2/glocal-listing')
      .send({ isPublished: true, titleEn: 'Pumpkin shoots', unitEn: 'bundle', [key]: value });
    expect(response.status).toBe(400);
    expect(response.body.success).toBe(false);
    expect(JSON.stringify(response.body)).toContain(key);
    expect(ProductService.saveProductGlocalListing).not.toHaveBeenCalled();
  }
);

test('a clean listing body still saves', async () => {
  ProductService.saveProductGlocalListing.mockResolvedValue(storedListing);
  const response = await request(app)
    .put('/api/v1/products/2/glocal-listing')
    .send({ isPublished: true, titleEn: 'Pumpkin shoots', unitEn: 'bundle' });
  expect(response.status).toBe(200);
  expect(ProductService.saveProductGlocalListing).toHaveBeenCalledTimes(1);
});

test('listing text limits are enforced', async () => {
  const tooLong = await request(app)
    .put('/api/v1/products/2/glocal-listing')
    .send({ unitEn: 'x'.repeat(101) });
  expect(tooLong.status).toBe(400);
  const badPin = await request(app)
    .put('/api/v1/products/2/glocal-listing')
    .send({ isPinned: 'maybe' });
  expect(badPin.status).toBe(400);
  expect(ProductService.saveProductGlocalListing).not.toHaveBeenCalled();
});
