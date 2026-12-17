import { axiosInstance } from './client';
import { ApiError } from './types';

const MESSAGES = {
  400: 'This file is not a supported image (JPEG, PNG, GIF or WebP).',
  413: 'This file is too large.',
  429: 'Too many uploads. Try again in a minute.',
  503: 'Image uploads are paused. Try again later.'
};

/**
 * The message to show for a failed image upload. 400, 413, 429 and 503 have fixed messages;
 * every other status (409, 403, ...) keeps the server's own message.
 * @param {ApiError} error
 * @returns {string}
 */
export function uploadImageMessage(error) {
  return MESSAGES[error?.statusCode] || error?.message || 'Upload failed.';
}

/**
 * Sends one or more image files as multipart form data. Shared by products and communities.
 * @param {{ path: string, field: string, files: File | File[], method?: 'post' | 'put' }} upload
 * @returns {Promise<object>} the parsed response body ({ success, data, message })
 * @throws {ApiError} message from `uploadImageMessage`, status in `statusCode`, server body in `details`
 */
export async function uploadImages({ path, field, files, method = 'post' }) {
  const form = new FormData();
  [].concat(files).forEach(file => form.append(field, file));
  try {
    const response = await axiosInstance[method](path, form, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
    return response.data;
  } catch (error) {
    const failure = ApiError.fromAxiosError(error);
    failure.message = uploadImageMessage(failure);
    throw failure;
  }
}
