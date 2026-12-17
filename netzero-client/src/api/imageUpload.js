import { axiosInstance } from './client';
import { ApiError } from './types';

const MESSAGES = {
  413: 'This file is too large.',
  429: 'Too many uploads. Try again in a minute.',
  503: 'Image uploads are paused. Try again later.'
};
const INVALID_UPLOAD = 'This file could not be uploaded. Use a JPEG, PNG, GIF or WebP image.';

/**
 * The message to show for a failed image upload. 413, 429 and 503 have fixed messages. A 400 keeps
 * the server's message, which says what was wrong (file too large, too many files, wrong type, not an
 * image), and has a fixed one only when the server sent none. Every other status (409, 403, ...) keeps
 * the server's own message.
 * @param {ApiError} error
 * @returns {string}
 */
export function uploadImageMessage(error) {
  if (MESSAGES[error?.statusCode]) return MESSAGES[error.statusCode];
  if (error?.statusCode === 400) return error.details?.message || INVALID_UPLOAD;
  return error?.message || 'Upload failed.';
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
