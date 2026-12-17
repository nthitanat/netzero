const express = require('express');
const CourseController = require('../controllers/CourseController');
const { asyncHandler } = require('../middleware/errorHandler');
const { privateNoStore } = require('../middleware/cacheControl');
const { imageOptions } = require('../middleware/imageResponse');
const { validateRequest } = require('../middleware/validateRequest');
const { courseImageParams, imageVersionQuery } = require('../validators/courseValidator');

// The only course route outside the Glocal catalog: the public image bytes (K14 applies).
const router = express.Router();

router.get(
  '/:courseId/images/:imageId',
  privateNoStore,
  validateRequest({ params: courseImageParams, query: imageVersionQuery }),
  asyncHandler(CourseController.sendCourseImage)
);
router.options('/:courseId/images/:imageId', imageOptions);

module.exports = router;
