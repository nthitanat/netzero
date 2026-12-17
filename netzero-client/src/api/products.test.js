import { axiosInstance } from './client';
import { productsService } from './products';

jest.mock('./client', () => {
  const http = { post: jest.fn() };
  return { __esModule: true, default: http, axiosInstance: http };
});

const file = new File(['x'], 'x.png', { type: 'image/png' });
const reply = { data: { success: true, data: { id: 5 }, message: 'Uploaded' } };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test.each([
  ['uploadProductThumbnail', file, 'thumbnail', 'thumbnail', 1],
  ['uploadProductCover', file, 'cover', 'cover', 1],
  ['uploadProductImages', [file, file], 'images', 'images', 2]
])('%s keeps its route, field and ApiResponse shape', async (method, files, route, field, count) => {
  axiosInstance.post.mockResolvedValue(reply);

  const result = await productsService[method](9, files);

  const [path, form] = axiosInstance.post.mock.calls[0];
  expect(path).toBe(`/api/v1/products/9/upload/${route}`);
  expect(form.getAll(field)).toHaveLength(count);
  expect(result).toMatchObject({ data: { id: 5 }, status: true, message: 'Uploaded' });
});

test('a failed product upload still rejects with the generic message and the HTTP status', async () => {
  axiosInstance.post.mockRejectedValue({ message: 'x', response: { status: 413, data: { message: 'raw' } } });

  await expect(productsService.uploadProductCover(9, file)).rejects.toMatchObject({
    message: 'Failed to upload product cover',
    statusCode: 413,
    details: { originalError: { message: 'raw' } }
  });
});
