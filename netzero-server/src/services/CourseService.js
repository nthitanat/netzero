const path = require('node:path');
const Community = require('../models/Community');
const Course = require('../models/Course');
const CourseCategory = require('../models/CourseCategory');
const CourseCurriculum = require('../models/CourseCurriculum');
const CourseImage = require('../models/CourseImage');
const CourseMiniContent = require('../models/CourseMiniContent');
const imageStorage = require('../adapters/courseImageStorage');
const { withDatabaseRead, withTransaction } = require('../config/database');
const { getStagingRoot } = require('../config/uploadRoot');
const { applicationError } = require('../errors/applicationError');
const { isCommunitySlug } = require('../utils/glocalCatalog');
const {
  DELIVERY_TYPES,
  IMAGE_ROLES,
  LESSON_TYPES,
  LEVELS,
  isCoursePublicId,
  isCourseCategorySlug,
  courseUrlProblem,
  instructorLinkProblem
} = require('../utils/courseCatalog');

// K14: an image is public only while its course is, so a hidden, unpublished or archived-community
// course answers 404 here at once. The model applies the same visibility predicate as the lists.
async function getPublicImage({ courseId, imageId }, context) {
  return withDatabaseRead(async (tx) => {
    const image = await CourseImage.findPublic({ courseId, imageId }, { tx });
    if (!image) throw applicationError('NOT_FOUND', 'Image not found');
    return {
      filePath: imageStorage.resolveStoragePath(image.relativePath),
      mimetype: image.mimetype,
      version: image.version
    };
  }, context);
}

// ---- Glocal course import (insert-only, M2) ----
// The import only ever inserts. An existing category or course is reported and left exactly as
// it is, and the only files it may remove are the ones the same call created.

const URL_FIELDS = Object.freeze(['sourceUrl', 'introVideoUrl']);
const SINGLE_IMAGE_ROLES = Object.freeze(['thumbnail', 'banner']);

function invalid(message) {
  return applicationError('VALIDATION', message);
}

// An empty text is stored as NULL, never ''.
function withoutEmptyText(record) {
  return Object.fromEntries(
    Object.entries(record || {}).map(([key, value]) => [
      key,
      typeof value === 'string' && value.trim() === '' ? null : value
    ])
  );
}

// Each slug that does not exist yet is inserted; an existing slug is never touched.
async function importCategories({ categories }, context) {
  const records = categories.map(withoutEmptyText);
  for (const record of records) {
    if (!isCourseCategorySlug(record.slug)) throw invalid('A category slug is not valid');
    if (record.isPublished && (!record.nameTh || !record.nameEn)) {
      throw invalid(`Published category ${record.slug} needs a Thai and an English name`);
    }
  }
  const slugs = records.map((record) => record.slug);
  if (new Set(slugs).size !== slugs.length) throw invalid('A category slug is listed twice');

  return withTransaction(async (tx) => {
    const found = new Set((await CourseCategory.findBySlugs(slugs, { tx })).map((row) => row.slug));
    const inserted = [];
    const existing = [];
    for (const record of records) {
      if (found.has(record.slug)) {
        existing.push(record.slug);
      } else {
        await CourseCategory.insert(record, { tx });
        inserted.push(record.slug);
      }
    }
    return { inserted, existing };
  }, context);
}

// Every check that needs no database, so a refused record never reaches a write.
function normalizeCourse(course) {
  const record = withoutEmptyText(course);
  if (!isCoursePublicId(record.publicId)) throw invalid('A course public ID is not valid');
  const label = `Course ${record.publicId}`;
  if (!isCourseCategorySlug(record.categorySlug)) throw invalid(`${label}: category is not valid`);
  if (record.communitySlug != null && !isCommunitySlug(record.communitySlug)) {
    throw invalid(`${label}: community is not valid`);
  }
  if (!DELIVERY_TYPES.includes(record.deliveryType)) {
    throw invalid(`${label}: delivery type is not valid`);
  }
  if (record.level != null && !LEVELS.includes(record.level)) {
    throw invalid(`${label}: level is not valid`);
  }
  // A missing price would reach Glocal as no price at all; 0 is a real (free) price.
  if (
    typeof record.priceAmount !== 'number' ||
    !Number.isFinite(record.priceAmount) ||
    record.priceAmount < 0
  ) {
    throw invalid(`${label}: price is required`);
  }
  for (const field of URL_FIELDS) {
    const problem = record[field] == null ? null : courseUrlProblem(record[field]);
    if (problem) throw invalid(`${label}: ${field} ${problem}`);
  }
  if (record.instructorLinks != null) {
    if (!Array.isArray(record.instructorLinks)) {
      throw invalid(`${label}: instructor links must be a list`);
    }
    for (const link of record.instructorLinks) {
      const problem = instructorLinkProblem(link);
      if (problem) throw invalid(`${label}: instructor link ${problem}`);
    }
  }

  const sections = (record.sections ?? []).map((section) => ({
    ...withoutEmptyText(section),
    lessons: (section.lessons ?? []).map(withoutEmptyText)
  }));
  const contents = (record.contents ?? []).map(withoutEmptyText);
  if (record.deliveryType === 'mini' && sections.length > 0) {
    throw invalid(`${label}: a mini course has no sections`);
  }
  if (record.deliveryType !== 'mini' && contents.length > 0) {
    throw invalid(`${label}: a full course has no mini items`);
  }
  for (const lesson of sections.flatMap((section) => section.lessons)) {
    if (!LESSON_TYPES.includes(lesson.lessonType)) {
      throw invalid(`${label}: lesson type is not valid`);
    }
  }
  const languages = record.languages ?? [];
  if (!Array.isArray(languages) || !languages.every((code) => typeof code === 'string')) {
    throw invalid(`${label}: languages must be a list of codes`);
  }
  return { ...record, sections, contents, languages };
}

function normalizeImages(images, label) {
  const records = images.map((image) => ({
    ...withoutEmptyText(image),
    stagedFile: image.stagedFile
  }));
  for (const image of records) {
    if (!IMAGE_ROLES.includes(image.role)) throw invalid(`${label}: image role is not valid`);
    // Committing removes the staged file, so only a copy directly in staging is accepted: a
    // path anywhere else could be a file this import did not create.
    const stagedPath = image.stagedFile?.path;
    if (
      typeof stagedPath !== 'string' ||
      path.dirname(path.resolve(stagedPath)) !== path.resolve(getStagingRoot())
    ) {
      throw invalid(`${label}: an image must be a staged copy`);
    }
  }
  for (const role of SINGLE_IMAGE_ROLES) {
    if (records.filter((image) => image.role === role).length > 1) {
      throw invalid(`${label}: a course has at most one ${role}`);
    }
  }
  return records;
}

// The category and the community are looked up by slug; a published course needs an active
// community (K14 would hide it at once otherwise).
async function resolveOwners(record, { tx }) {
  const label = `Course ${record.publicId}`;
  const [category] = await CourseCategory.findBySlugs([record.categorySlug], { tx });
  if (!category) throw invalid(`${label}: unknown category ${record.categorySlug}`);
  if (record.communitySlug == null) return { categoryId: category.categoryId, communityId: null };
  const community = await Community.findBySlug(record.communitySlug, { tx });
  if (!community) throw invalid(`${label}: unknown community ${record.communitySlug}`);
  if (record.isPublished && community.status !== 'active') {
    throw invalid(`${label}: community ${record.communitySlug} is not active`);
  }
  return { categoryId: category.categoryId, communityId: community.communityId };
}

async function insertOutline(courseId, record, storedImages, { tx }) {
  let lessons = 0;
  for (const section of record.sections) {
    const sectionId = await CourseCurriculum.insertSection({ ...section, courseId }, { tx });
    for (const lesson of section.lessons) {
      await CourseCurriculum.insertLesson({ ...lesson, courseId, sectionId }, { tx });
      lessons += 1;
    }
  }
  for (const item of record.contents) {
    // A mini item's video thumbnail is the video_thumbnail image at the item's position.
    const thumbnail = storedImages.find(
      (image) => image.role === 'video_thumbnail' && image.displayPosition === item.position
    );
    await CourseMiniContent.insert(
      { ...item, courseId, videoThumbnailImageId: thumbnail?.imageId ?? null },
      { tx }
    );
  }
  return lessons;
}

// After a failed transaction: when the rollback is certain, the files this call committed are
// removed; when the commit outcome is unknown, the rows may exist, so every file is kept and the
// course needs reconciliation. No other file is ever removed.
async function settleFailedImport(error, { publicId, courseId, committed }) {
  if (error.commitOutcomeUnknown) {
    return {
      status: 'needs reconciliation',
      publicId,
      courseId,
      keptFiles: [...committed],
      removedFiles: []
    };
  }
  const results = await Promise.allSettled(
    committed.map((storagePath) => imageStorage.discardStoredImage(storagePath))
  );
  return {
    status: 'rolled back',
    publicId,
    courseId: null,
    keptFiles: committed.filter((_, index) => results[index].status === 'rejected'),
    removedFiles: committed.filter((_, index) => results[index].status === 'fulfilled')
  };
}

// Inserts one normalized course with its images, details, languages and outline in one
// transaction, or reports it as existing and writes nothing. `images` are staged copies on the
// upload root's filesystem; the caller owns any staged copy this call does not commit.
async function importCourse({ actorId, course, images = [] }, context) {
  const record = normalizeCourse(course);
  const imageRecords = normalizeImages(images, `Course ${record.publicId}`);
  const committed = [];
  let courseId = null;
  try {
    return await withTransaction(async (tx) => {
      const existing = await Course.findIdsByPublicIds([record.publicId], { tx });
      if (existing.has(record.publicId)) {
        return {
          status: 'existing',
          courseId: existing.get(record.publicId),
          counts: { sections: 0, lessons: 0, contents: 0, images: 0, languages: 0 }
        };
      }
      const owners = await resolveOwners(record, { tx });
      courseId = await Course.insert({ ...record, ...owners }, { tx });

      const storedImages = [];
      for (const image of imageRecords) {
        context?.signal?.throwIfAborted();
        const file = await imageStorage.commitUpload({
          file: image.stagedFile,
          courseId,
          role: image.role
        });
        committed.push(file.storagePath);
        const imageId = await CourseImage.insert(
          {
            courseId,
            role: image.role,
            displayPosition: image.displayPosition ?? null,
            relativePath: file.storagePath,
            mimetype: file.mimetype,
            size: file.size,
            width: file.width,
            height: file.height,
            altTh: image.altTh,
            altEn: image.altEn,
            uploadedBy: actorId
          },
          { tx }
        );
        storedImages.push({ ...image, imageId });
      }
      const imageIdOf = (role) =>
        storedImages.find((image) => image.role === role)?.imageId ?? null;

      await Course.insertDetails(
        {
          ...record,
          courseId,
          thumbnailImageId: imageIdOf('thumbnail'),
          bannerImageId: imageIdOf('banner')
        },
        { tx }
      );
      await Course.insertLanguages(courseId, record.languages, { tx });
      const lessons = await insertOutline(courseId, record, storedImages, { tx });

      const outline = await Course.countPublishedChildren(courseId, { tx });
      if (record.isPublished && !(outline?.publishedChildren >= 1)) {
        throw applicationError('CONFLICT', 'A published course needs published content');
      }
      return {
        status: 'inserted',
        courseId,
        counts: {
          sections: record.sections.length,
          lessons,
          contents: record.contents.length,
          images: storedImages.length,
          languages: record.languages.length
        }
      };
    }, context);
  } catch (caught) {
    // A file Sharp refuses fails inside the transaction, before any commit.
    const error =
      caught.code === 'INVALID_IMAGE' ? applicationError('VALIDATION', caught.message) : caught;
    error.importOutcome = await settleFailedImport(error, {
      publicId: record.publicId,
      courseId,
      committed
    });
    throw error;
  }
}

module.exports = { getPublicImage, importCategories, importCourse };
