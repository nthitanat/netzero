process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://example.org/netzero-api';

jest.mock('../services/ProductService', () => ({
  uploadProductImages: jest.fn(),
  getProductImagePath: jest.fn(),
  getProductById: jest.fn(),
  authorizeProductImageUpload: jest.fn()
}));

const ProductService = require('../services/ProductService');
const ProductController = require('./ProductController');

function response() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
    setHeader: jest.fn(),
    removeHeader: jest.fn(),
    sendFile: jest.fn()
  };
}

beforeEach(() => jest.clearAllMocks());

test('upload returns the versioned public thumbnail route instead of a disk path URL', async () => {
  ProductService.uploadProductImages.mockResolvedValue([
    {
      filename: 'thumbnail_42.jpg',
      relativePath: 'files/products/thumbnail/42/thumbnail_42.jpg',
      size: 100,
      mimetype: 'image/jpeg',
      version: 3
    }
  ]);
  const req = {
    validated: { params: { id: 42 } },
    file: { path: '/tmp/staged.jpg' },
    user: { userId: 1 },
    protocol: 'http',
    get: () => 'injected.invalid'
  };
  const res = response();
  await ProductController.uploadProductThumbnail(req, res);
  expect(res.json).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        url: 'https://example.org/netzero-api/api/v1/products/42/thumbnail?v=3'
      })
    })
  );
});

test('gallery upload returns the numbered, versioned public route', async () => {
  ProductService.uploadProductImages.mockResolvedValue([
    {
      filename: 'image_3.png',
      relativePath: 'files/products/images/42/image_3.png',
      size: 100,
      mimetype: 'image/png',
      index: 3,
      version: 1
    }
  ]);
  const req = {
    validated: { params: { id: 42 } },
    files: [{ path: '/tmp/staged.png' }],
    user: { userId: 1 },
    protocol: 'http',
    get: () => 'injected.invalid'
  };
  const res = response();
  await ProductController.uploadProductImages(req, res);
  expect(res.json).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        files: [
          expect.objectContaining({
            url: 'https://example.org/netzero-api/api/v1/products/42/images/3?v=1'
          })
        ]
      })
    })
  );
});

test('a file removed between lookup and delivery loses binary and public cache headers', async () => {
  ProductService.getProductImagePath.mockResolvedValue({
    filePath: '/tmp/unpublished.jpg',
    mimetype: 'image/jpeg'
  });
  const res = response();
  res.sendFile.mockImplementation((path, callback) =>
    callback(Object.assign(new Error(path), { code: 'ENOENT' }))
  );
  const next = jest.fn();
  await ProductController.getProductThumbnail({ validated: { params: { id: 42 } } }, res, next);
  expect(res.removeHeader).toHaveBeenCalledWith('Content-Type');
  expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  expect(next).toHaveBeenCalledWith(
    expect.objectContaining({ code: 'NOT_FOUND', message: 'Product image file not found' })
  );
});

test('fetch uses the stored image MIME type', async () => {
  ProductService.getProductImagePath.mockResolvedValue({
    filePath: '/tmp/thumbnail_42.jpg',
    mimetype: 'image/jpeg'
  });
  const req = { validated: { params: { id: 42 } } };
  const res = response();
  await ProductController.getProductThumbnail(req, res, jest.fn());
  expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'image/jpeg');
  expect(res.sendFile).toHaveBeenCalledWith('/tmp/thumbnail_42.jpg', expect.any(Function));
});

test('image URLs carry the version', async () => {
  ProductService.getProductById.mockResolvedValue({
    productId: 7,
    images: [
      { role: 'thumbnail', version: 2 },
      { role: 'cover', version: 3 }
    ]
  });
  const res = response();
  await ProductController.getProductById({ validated: { params: { id: 7 } } }, res);
  const { data } = res.json.mock.calls[0][0];
  expect(data.cover_url).toBe('https://example.org/netzero-api/api/v1/products/7/cover?v=3');
  expect(data.thumbnail_url).toBe('https://example.org/netzero-api/api/v1/products/7/thumbnail?v=2');
});

test('legacy images have no version', async () => {
  ProductService.getProductById.mockResolvedValue({
    productId: 7,
    images: [{ role: 'thumbnail' }, { role: 'cover', version: null }]
  });
  const res = response();
  await ProductController.getProductById({ validated: { params: { id: 7 } } }, res);
  const { data } = res.json.mock.calls[0][0];
  expect(data.cover_url).toBe('https://example.org/netzero-api/api/v1/products/7/cover');
  expect(data.thumbnail_url).toBe('https://example.org/netzero-api/api/v1/products/7/thumbnail');
});

test('admitImageUpload authorizes the actor for the product and continues', async () => {
  ProductService.authorizeProductImageUpload.mockResolvedValue();
  const next = jest.fn();
  const req = {
    user: { userId: 4 },
    validated: { params: { id: 7 } },
    executionContext: { signal: {} }
  };
  await ProductController.admitImageUpload(req, response(), next);
  expect(ProductService.authorizeProductImageUpload).toHaveBeenCalledWith(
    { actor: req.user, productId: 7 },
    req.executionContext
  );
  expect(next).toHaveBeenCalledWith();
});
