const GlocalCourseService = require('../services/GlocalCourseService');
const { sendSuccess } = require('../middleware/response');
const { setPublicCatalogCache } = require('../middleware/cacheControl');
const {
  serializeCategory,
  serializeCourseSummary,
  serializeCourseDetail
} = require('./courseSerializer');

async function listCategories(req, res) {
  const { limit, offset } = req.validated.query;
  const rows = await GlocalCourseService.listCategories(
    { filters: { limit, offset } },
    req.executionContext
  );
  setPublicCatalogCache(res);
  return sendSuccess(res, {
    message: 'Course categories retrieved successfully',
    data: rows.map(serializeCategory),
    count: rows.length
  });
}

async function listCourses(req, res) {
  const rows = await GlocalCourseService.listCourses(
    { filters: req.validated.query },
    req.executionContext
  );
  setPublicCatalogCache(res);
  return sendSuccess(res, {
    message: 'Courses retrieved successfully',
    data: rows.map(serializeCourseSummary),
    count: rows.length
  });
}

async function getCourse(req, res) {
  const row = await GlocalCourseService.getCourse(
    { publicId: req.validated.params.courseId },
    req.executionContext
  );
  setPublicCatalogCache(res);
  return sendSuccess(res, {
    message: 'Course retrieved successfully',
    data: serializeCourseDetail(row)
  });
}

module.exports = { listCategories, listCourses, getCourse };
