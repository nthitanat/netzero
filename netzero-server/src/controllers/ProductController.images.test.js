process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://example.org/netzero-api';

jest.mock('../services/ProductService', () => ({
  uploadProductImages: jest.fn(),
  getProductImagePath: jest.fn()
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

test('upload returns the public thumbnail route instead of a disk path URL', async () => {
  ProductService.uploadProductImages.mockResolvedValue([
    {
      filename: 'thumbnail_42.jpg',
      relativePath: 'files/products/thumbnail/42/thumbnail_42.jpg',
      size: 100,
      mimetype: 'image/jpeg'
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
        url: 'https://example.org/netzero-api/api/v1/products/42/thumbnail'
      })
    })
  );
});

test('gallery upload returns the numbered public route', async () => {
  ProductService.uploadProductImages.mockResolvedValue([
    {
      filename: 'image_3.png',
      relativePath: 'files/products/images/42/image_3.png',
      size: 100,
      mimetype: 'image/png',
      index: 3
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
            url: 'https://example.org/netzero-api/api/v1/products/42/images/3'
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
