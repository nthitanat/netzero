const { applicationError } = require('../errors/applicationError');
const config = require('../config/env');
const IMAGE_CACHE_SECONDS = config.cache.imageMaxAgeSeconds;

function imageOptions(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Requested-With, Accept, Origin, Cache-Control'
  );
  return res.sendStatus(200);
}

// `cacheControl` is for the rare private image (a signed-in preview): public is the default.
function sendImage(res, next, { image, missingMessage, cacheControl }) {
  res.setHeader('Content-Type', image.mimetype);
  res.setHeader('Cache-Control', cacheControl ?? `public, max-age=${IMAGE_CACHE_SECONDS}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Requested-With, Accept, Origin, Cache-Control'
  );
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.sendFile(image.filePath, (error) => {
    if (!error) return;
    if (res.headersSent || res.destroyed) return next(error);
    for (const header of [
      'Content-Type',
      'Content-Length',
      'Accept-Ranges',
      'Last-Modified',
      'ETag',
      'Content-Range'
    ]) {
      res.removeHeader(header);
    }
    res.setHeader('Cache-Control', 'no-store');
    if (error.statusCode === 416) {
      if (error.headers?.['Content-Range'])
        res.setHeader('Content-Range', error.headers['Content-Range']);
      return next(
        applicationError('INVALID_RANGE', 'Requested range is not satisfiable', { cause: error })
      );
    }
    if (error.code === 'ENOENT' || error.statusCode === 404 || error.status === 404) {
      return next(applicationError('NOT_FOUND', missingMessage, { cause: error }));
    }
    return next(
      applicationError('IMAGE_UNAVAILABLE', 'Image is temporarily unavailable', { cause: error })
    );
  });
}

module.exports = { sendImage, imageOptions };
