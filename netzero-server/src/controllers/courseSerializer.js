const { imageUrl } = require('./imageSerializer');
const { courseUrlProblem, instructorLinkProblem } = require('../utils/courseCatalog');

// `{ th, en }` with each language falling back to the other (public reads only). Never null.
function bilingual(th, en) {
  const first = th || en || '';
  return { th: first, en: en || th || '' };
}

// `{ th, en }`, or null when neither language has text.
function bilingualOrNull(th, en) {
  return th || en ? bilingual(th, en) : null;
}

// A stored list entry is either `{ th, en }` or a plain string that serves both languages.
function textEntry(entry) {
  if (typeof entry === 'string') return bilingualOrNull(entry, entry);
  if (entry && typeof entry === 'object') return bilingualOrNull(entry.th, entry.en);
  return null;
}

function textList(value) {
  return (Array.isArray(value) ? value : []).map(textEntry).filter((entry) => entry !== null);
}

function courseImageUrl(image) {
  if (!image) return null;
  return imageUrl({
    path: `/courses/${image.courseId}/images/${image.imageId}`,
    version: image.version
  });
}

// A stored URL that fails the one URL rule is not published.
const safeUrl = (value) => (value && !courseUrlProblem(value) ? value : null);

function serializeDuration(row) {
  if (row.deliveryType === 'mini') return row.durationLabel ? { label: row.durationLabel } : {};
  const duration = {};
  if (row.durationHours != null) duration.hours = row.durationHours;
  if (row.durationMinutes != null) duration.minutes = row.durationMinutes;
  if (row.sessionCount != null) duration.sessions = row.sessionCount;
  return duration;
}

function serializeCategory(category) {
  return {
    slug: category.slug,
    name: bilingual(category.nameTh, category.nameEn),
    description: bilingualOrNull(category.descriptionTh, category.descriptionEn),
    icon: category.icon,
    courseCount: category.courseCount
  };
}

// The public catalog: no account, contact or edit-tracking fields. Rating and enrollment are
// not collected in phase 1 and stay null.
function serializeCourseSummary(row) {
  return {
    id: row.publicId,
    format: row.deliveryType === 'mini' ? 'mini' : 'full',
    category: {
      slug: row.categorySlug,
      name: bilingual(row.categoryNameTh, row.categoryNameEn)
    },
    community: row.communitySlug
      ? { slug: row.communitySlug, name: bilingual(row.communityNameTh, row.communityNameEn) }
      : null,
    title: bilingual(row.titleTh, row.titleEn),
    description: bilingual(row.summaryTh, row.summaryEn),
    level: row.level ?? null,
    language: row.languages ?? [],
    price: {
      amount: row.priceAmount == null ? null : Number(row.priceAmount),
      currency: row.currency
    },
    featured: Boolean(row.isFeatured),
    rating: null,
    studentsEnrolled: null,
    thumbnail: courseImageUrl(row.thumbnail),
    duration: serializeDuration(row),
    certificate: Boolean(row.hasCertificate),
    learningObjectives: textList(row.learningObjectives)
  };
}

function serializeInstructor(row) {
  const name = bilingualOrNull(row.instructorNameTh, row.instructorNameEn);
  if (!name) return null;
  return {
    name,
    title: bilingualOrNull(row.instructorTitleTh, row.instructorTitleEn),
    affiliation: row.instructorAffiliation ?? null,
    bio: bilingualOrNull(row.instructorBioTh, row.instructorBioEn),
    links: (Array.isArray(row.instructorLinks) ? row.instructorLinks : [])
      .filter((link) => !instructorLinkProblem(link))
      .map((link) => ({ kind: link.kind, url: link.url }))
  };
}

function serializeCurriculum(sections) {
  return sections.map((section) => ({
    sectionId: section.sectionId,
    title: bilingual(section.titleTh, section.titleEn),
    duration: section.durationLabel ?? null,
    lessons: section.lessons.map((lesson) => ({
      lessonId: lesson.lessonId,
      title: bilingual(lesson.titleTh, lesson.titleEn),
      type: lesson.lessonType,
      duration: lesson.durationLabel ?? null,
      isPreview: lesson.isPreview
    }))
  }));
}

function serializeContents(items, videoThumbnails) {
  return items.map((item) =>
    item.contentType === 'video'
      ? {
          type: 'video',
          provider: item.videoProvider,
          videoKey: item.videoKey,
          duration: item.durationLabel ?? null,
          thumbnail: courseImageUrl(videoThumbnails[item.videoThumbnailImageId])
        }
      : { type: 'reading', body: bilingual(item.bodyTh, item.bodyEn) }
  );
}

// A full course carries `curriculum`, a mini course carries `contents`; the other key is absent.
function serializeCourseDetail(row) {
  const images = row.images ?? {};
  const detail = {
    ...serializeCourseSummary(row),
    fullDescription: bilingualOrNull(row.fullDescriptionTh, row.fullDescriptionEn),
    prerequisites: bilingualOrNull(row.prerequisitesTh, row.prerequisitesEn),
    requirements: bilingualOrNull(row.requirementsTh, row.requirementsEn),
    instructor: serializeInstructor(row),
    banner: courseImageUrl(images.banner),
    sourceUrl: safeUrl(row.sourceUrl),
    introVideo: safeUrl(row.introVideoUrl)
      ? {
          url: row.introVideoUrl,
          duration: row.introVideoDuration ?? null,
          external: Boolean(row.introVideoIsExternal)
        }
      : null
  };
  if (row.contents) detail.contents = serializeContents(row.contents, images.videoThumbnails ?? {});
  else detail.curriculum = serializeCurriculum(row.curriculum ?? []);
  return detail;
}

module.exports = { serializeCategory, serializeCourseSummary, serializeCourseDetail };
