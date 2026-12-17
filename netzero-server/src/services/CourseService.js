const config = require('../config/env');
const Course = require('../models/Course');
const CourseCategory = require('../models/CourseCategory');
const CourseImage = require('../models/CourseImage');
const CourseCurriculum = require('../models/CourseCurriculum');
const CourseMiniContent = require('../models/CourseMiniContent');
const { withDatabaseRead } = require('../config/database');
const { applicationError } = require('../errors/applicationError');

const DEFAULT_PAGE_SIZE = config.pagination.defaultPageSize;
const MAX_PAGE_SIZE = config.pagination.maxPageSize;

function page({ limit, offset }) {
  return { limit: Math.min(limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE), offset: offset ?? 0 };
}

async function listCategories({ filters }, context) {
  return withDatabaseRead(
    (tx) => CourseCategory.listPublicWithCounts(page(filters), { tx }),
    context
  );
}

// Languages and thumbnails come in one query each for the whole page, so the cost does not grow
// with the number of courses.
async function listCourses({ filters }, context) {
  return withDatabaseRead(async (tx) => {
    const rows = await Course.listPublic({ ...filters, ...page(filters) }, { tx });
    const courseIds = rows.map((row) => row.courseId);
    const languages = await Course.listLanguages(courseIds, { tx });
    const images = await CourseImage.findForCourses(courseIds, { tx });
    return rows.map((row) => ({
      ...row,
      languages: languages
        .filter((entry) => entry.courseId === row.courseId)
        .map((entry) => entry.languageCode),
      thumbnail:
        images.find((image) => image.courseId === row.courseId && image.role === 'thumbnail') ??
        null
    }));
  }, context);
}

// A missing, draft or hidden course looks the same from outside: the model returns only courses
// that pass the visibility rule. Each table is read once inside one read transaction, so the page
// is a single consistent snapshot.
async function getCourse({ publicId }, context) {
  return withDatabaseRead(async (tx) => {
    const row = await Course.findPublicByPublicId(publicId, { tx });
    if (!row) throw applicationError('NOT_FOUND', 'Course not found');
    const languages = await Course.listLanguages([row.courseId], { tx });
    const images = await CourseImage.findForCourses([row.courseId], { tx });
    const thumbnail = images.find((image) => image.role === 'thumbnail') ?? null;
    const videoThumbnails = {};
    for (const image of images) {
      if (image.role === 'video_thumbnail') videoThumbnails[image.imageId] = image;
    }
    const outline =
      row.outlineKind === 'mini'
        ? { contents: await CourseMiniContent.listPublished(row.courseId, { tx }) }
        : { curriculum: await CourseCurriculum.listPublished(row.courseId, { tx }) };
    return {
      ...row,
      languages: languages.map((entry) => entry.languageCode),
      thumbnail,
      images: {
        thumbnail,
        banner: images.find((image) => image.role === 'banner') ?? null,
        videoThumbnails
      },
      ...outline
    };
  }, context);
}

module.exports = { listCategories, listCourses, getCourse };
