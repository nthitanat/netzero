import { axiosInstance } from './client';
import { uploadImages, uploadImageMessage } from './imageUpload';
import { ApiError } from './types';

jest.mock('./client', () => {
  const http = { post: jest.fn(), put: jest.fn() };
  return { __esModule: true, default: http, axiosInstance: http };
});

const refusal = (status, message) => ({
  message: `Request failed with status code ${status}`,
  response: { status, data: { success: false, message } }
});

beforeEach(() => jest.clearAllMocks());

test('sends multipart with the field name', async () => {
  const body = { success: true, data: { id: 7 } };
  axiosInstance.post.mockResolvedValue({ data: body });
  const first = new File(['a'], 'a.png', { type: 'image/png' });
  const second = new File(['b'], 'b.png', { type: 'image/png' });

  await expect(uploadImages({ path: '/x/gallery', field: 'images', files: [first, second] })).resolves.toEqual(body);

  const [path, form, config] = axiosInstance.post.mock.calls[0];
  expect(path).toBe('/x/gallery');
  expect(form).toBeInstanceOf(FormData);
  expect(form.getAll('images')).toEqual([first, second]);
  expect(config.headers['Content-Type']).toBe('multipart/form-data');
});

test('accepts a single file and the put method', async () => {
  axiosInstance.put.mockResolvedValue({ data: { success: true, data: {} } });
  const file = new File(['a'], 'a.png', { type: 'image/png' });

  await uploadImages({ path: '/x/photo', field: 'photo', files: file, method: 'put' });

  expect(axiosInstance.post).not.toHaveBeenCalled();
  expect(axiosInstance.put.mock.calls[0][1].getAll('photo')).toEqual([file]);
});

test.each([
  [413, 'This file is too large.'],
  [429, 'Too many uploads. Try again in a minute.'],
  [503, 'Image uploads are paused. Try again later.']
])('maps %i to its fixed message', async (status, message) => {
  axiosInstance.post.mockRejectedValue(refusal(status, 'raw server text'));

  const failure = uploadImages({ path: '/x', field: 'cover', files: [new File(['a'], 'a.png')] });

  await expect(failure).rejects.toMatchObject({ name: 'ApiError', message, statusCode: status });
});

test.each([
  'File too large. Maximum size is 5MB.',
  'Too many files. Maximum is 10 files.',
  'Invalid file type. Only JPEG, PNG, GIF, and WebP images are allowed.'
])('keeps the server message of a 400: %s', async (message) => {
  axiosInstance.post.mockRejectedValue(refusal(400, message));

  const failure = uploadImages({ path: '/x', field: 'images', files: [new File(['a'], 'a.png')] });

  await expect(failure).rejects.toMatchObject({ name: 'ApiError', message, statusCode: 400 });
});

test('a 400 without a server message gets the image message', async () => {
  axiosInstance.post.mockRejectedValue({
    message: 'Request failed with status code 400',
    response: { status: 400, data: {} }
  });

  await expect(uploadImages({ path: '/x', field: 'cover', files: [new File(['a'], 'a.png')] })).rejects.toMatchObject({
    message: 'This file could not be uploaded. Use a JPEG, PNG, GIF or WebP image.',
    statusCode: 400
  });
});

test('maps 413 to the size message', () => {
  expect(uploadImageMessage(new ApiError('Payload Too Large', 'SERVER_ERROR', 413))).toBe('This file is too large.');
});

test('maps 503 to the paused message', () => {
  expect(uploadImageMessage(new ApiError('down', 'SERVER_ERROR', 503))).toBe('Image uploads are paused. Try again later.');
});

test('keeps the server message for 409 and other statuses', async () => {
  expect(uploadImageMessage(new ApiError('Gallery is full (60 images)', 'SERVER_ERROR', 409))).toBe('Gallery is full (60 images)');
  expect(uploadImageMessage(new ApiError('Not allowed', 'AUTHORIZATION_ERROR', 403))).toBe('Not allowed');
  axiosInstance.post.mockRejectedValue(refusal(409, 'Gallery is full (60 images)'));
  await expect(uploadImages({ path: '/x', field: 'images', files: [] })).rejects.toMatchObject({
    message: 'Gallery is full (60 images)',
    statusCode: 409
  });
});

test('a network failure keeps its message', async () => {
  axiosInstance.post.mockRejectedValue({ message: 'Network Error', request: {} });

  await expect(uploadImages({ path: '/x', field: 'cover', files: [new File(['a'], 'a.png')] })).rejects.toMatchObject({
    message: 'Network error occurred',
    statusCode: 0
  });
});
