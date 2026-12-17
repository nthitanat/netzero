const express = require('express');
const GlocalCourseController = require('../controllers/GlocalCourseController');
const { asyncHandler } = require('../middleware/errorHandler');
const { validateRequest } = require('../middleware/validateRequest');
const {
  categoryQuery,
  catalogQuery,
  courseParams
} = require('../validators/glocalCourseValidator');

const router = express.Router();

router.get(
  '/course-categories',
  validateRequest({ query: categoryQuery }),
  asyncHandler(GlocalCourseController.listCategories)
);
router.get(
  '/courses',
  validateRequest({ query: catalogQuery }),
  asyncHandler(GlocalCourseController.listCourses)
);
router.get(
  '/courses/:courseId',
  validateRequest({ params: courseParams }),
  asyncHandler(GlocalCourseController.getCourse)
);

module.exports = router;
