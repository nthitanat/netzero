const CourseService = require('../services/CourseService');
const { sendImage } = require('../middleware/imageResponse');

// Public and cacheable, so the 404 for a missing, hidden or archived image is set no-store first
// and `sendImage` replaces it with the public cache header only when it serves a file.
async function sendCourseImage(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  const { courseId, imageId } = req.validated.params;
  const image = await CourseService.getPublicImage({ courseId, imageId }, req.executionContext);
  req.executionContext?.signal?.throwIfAborted();
  return sendImage(res, next, { image, missingMessage: 'Image file not found' });
}

module.exports = { sendCourseImage };
