const { LINK_KINDS, validateLinkValue } = require('./communityLinks');
const { isCommunitySlug } = require('./glocalCatalog');

const LEVELS = Object.freeze(['beginner', 'intermediate', 'advanced']);
const DELIVERY_TYPES = Object.freeze(['mini', 'local', 'external']);
const IMAGE_ROLES = Object.freeze(['thumbnail', 'banner', 'video_thumbnail']);
const LESSON_TYPES = Object.freeze(['video', 'reading', 'quiz']);

// Same shape as the `chk_courses_public_id` CHECK. The database `$` lets a trailing newline
// through; JavaScript's `$` does not (no `m` flag), so this stays the stricter gate.
const COURSE_PUBLIC_ID_PATTERN = /^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/;
const MAX_PUBLIC_ID_LENGTH = 80;

// Instructor links never carry contact details (X3).
const CONTACT_KINDS = new Set(['phone', 'email']);

function isCoursePublicId(value) {
  return (
    typeof value === 'string' &&
    value.length <= MAX_PUBLIC_ID_LENGTH &&
    COURSE_PUBLIC_ID_PATTERN.test(value)
  );
}

function isCourseCategorySlug(value) {
  return isCommunitySlug(value);
}

// Every stored course URL is an https address without credentials or control characters.
function courseUrlProblem(value) {
  return validateLinkValue('website', value);
}

// Returns null when the instructor link is acceptable, otherwise a short reason.
function instructorLinkProblem(link) {
  const { kind, url } = link || {};
  if (!LINK_KINDS.includes(kind) || CONTACT_KINDS.has(kind)) return 'kind is not supported';
  return courseUrlProblem(url);
}

module.exports = {
  LEVELS,
  DELIVERY_TYPES,
  IMAGE_ROLES,
  LESSON_TYPES,
  COURSE_PUBLIC_ID_PATTERN,
  isCoursePublicId,
  isCourseCategorySlug,
  courseUrlProblem,
  instructorLinkProblem
};
