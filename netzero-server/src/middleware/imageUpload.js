const multer = require('multer');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const config = require('../config/env');
const { getStagingRoot } = require('../config/uploadRoot');
const { applicationError } = require('../errors/applicationError');

const MAX_ACTIVE_UPLOADS = 2;
const activeStreams = new WeakMap();
let activeUploads = 0;

function payloadTooLarge() {
  return applicationError('PAYLOAD_TOO_LARGE', 'Upload exceeds the request size limit');
}

function meterUpload(req, busboy) {
  const signal = req.executionContext?.signal;
  let bytes = 0;

  function stop(error) {
    req.unpipe(busboy);
    busboy.destroy(error);
  }
  function count(chunk) {
    bytes += chunk.length;
    if (bytes > config.upload.maxProductRequestBytes && !busboy.destroyed) stop(payloadTooLarge());
  }
  function cancel() {
    if (!busboy.destroyed) stop(signal.reason);
  }
  function detach() {
    req.off('data', count);
    signal?.removeEventListener('abort', cancel);
    activeStreams.delete(req);
  }
  activeStreams.set(req, detach);
  req.on('data', count);
  signal?.addEventListener('abort', cancel, { once: true });
  req.pipe(busboy);
}

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'image/webp'
]);
const INVALID_FILE_TYPE = 'Invalid file type. Only JPEG, PNG, GIF, and WebP images are allowed.';

function stagedFiles(req) {
  return [...(req.files ?? []), ...(req.file ? [req.file] : [])];
}

// Every file Multer staged is removed when the request ends, whichever way it ended.
// Handlers consume what they commit, so already-removed files are expected.
async function discardStaged(req) {
  await Promise.all(
    stagedFiles(req).map((file) =>
      fs.promises.unlink(file.path).catch((error) => {
        if (error.code !== 'ENOENT')
          console.error('Unable to discard staged upload', { requestId: req.id });
      })
    )
  );
}

function createImageUpload({ field, maxCount, handler }) {
  const storage = multer.diskStorage({
    destination(req, file, callback) {
      const directory = getStagingRoot();
      fs.mkdir(directory, { recursive: true }, (error) => callback(error, directory));
    },
    filename(req, file, callback) {
      callback(null, randomUUID() + '.upload');
    }
  });
  const upload = multer({
    storage,
    streamHandler: meterUpload,
    fileFilter(req, file, callback) {
      if (ALLOWED_IMAGE_TYPES.has(file.mimetype)) return callback(null, true);
      const error = new Error(INVALID_FILE_TYPE);
      error.code = 'INVALID_FILE_TYPE';
      return callback(error);
    },
    limits: {
      fileSize: config.upload.maxSize,
      files: config.upload.maxFiles,
      fields: 5,
      fieldSize: 1024
    }
  });
  const parse = maxCount === 1 ? upload.single(field) : upload.array(field, maxCount);

  return async function uploadImageFiles(req, res, next) {
    const signal = req.executionContext?.signal;
    if (signal?.aborted) return next(signal.reason);
    if (Number(req.headers['content-length']) > config.upload.maxProductRequestBytes)
      return next(payloadTooLarge());
    if (activeUploads >= MAX_ACTIVE_UPLOADS) {
      return next(applicationError('SERVICE_BUSY', 'Image uploads are temporarily busy'));
    }
    activeUploads += 1;
    let failure;
    try {
      await new Promise((resolve, reject) => {
        parse(req, res, (error) => (error ? reject(mapUploadError(error)) : resolve()));
      });
      await handler(req, res, next);
    } catch (error) {
      failure = error;
    } finally {
      activeStreams.get(req)?.();
      activeUploads -= 1;
    }
    // Clean up before the error response goes out, so a failed request leaves no staged file.
    await discardStaged(req);
    if (failure) return next(failure);
  };
}

function mapUploadError(error) {
  if (error.statusCode) return error;
  let message = 'File upload error';
  if (error.code === 'LIMIT_FILE_SIZE') {
    message =
      'File too large. Maximum size is ' +
      Math.round(config.upload.maxSize / (1024 * 1024)) +
      'MB.';
  } else if (error.code === 'LIMIT_FILE_COUNT') {
    message = 'Too many files. Maximum is ' + config.upload.maxFiles + ' files.';
  } else if (error.code === 'LIMIT_UNEXPECTED_FILE') {
    message = 'Unexpected field in file upload: ' + error.field;
  } else if (error.code === 'INVALID_FILE_TYPE') {
    message = INVALID_FILE_TYPE;
  }
  const uploadError = new Error(message, { cause: error });
  uploadError.statusCode = 400;
  return uploadError;
}

module.exports = { createImageUpload };
