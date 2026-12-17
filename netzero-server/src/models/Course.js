const { pool } = require('../config/database');

// K14: a course is public only when the course, its category and (when it has one) its owning
// community are all visible. Aliases: `c` = courses, `cat` = course_categories, `com` = communities.
// CourseCategory and CourseImage reuse these two fragments, so the rule exists once.
const PUBLIC_COURSE_JOINS = `
  JOIN course_categories cat ON cat.id = c.category_id
  LEFT JOIN communities com ON com.id = c.community_id`;
const PUBLIC_COURSE_SQL =
  "c.is_published = 1 AND cat.is_published = 1 AND (c.community_id IS NULL OR com.status = 'active')";

const COURSE_COLUMNS = `
  c.id, c.public_id, c.category_id, c.community_id, c.delivery_type, c.title_th, c.title_en,
  c.summary_th, c.summary_en, c.level, c.is_featured, c.is_published, c.sort_order, c.price_amount,
  c.currency, c.rating, c.duration_hours, c.duration_minutes, c.session_count, c.duration_label,
  c.outline_kind, cat.slug AS category_slug, cat.name_th AS category_name_th,
  cat.name_en AS category_name_en, com.slug AS community_slug, com.name_th AS community_name_th,
  com.name_en AS community_name_en`;

const DETAIL_COLUMNS = `
  d.course_id AS detail_course_id, d.thumbnail_image_id, d.banner_image_id, d.full_description_th,
  d.full_description_en, d.prerequisites_th, d.prerequisites_en, d.requirements_th,
  d.requirements_en, d.learning_objectives, d.instructor_name_th, d.instructor_name_en,
  d.instructor_title_th, d.instructor_title_en, d.instructor_affiliation, d.instructor_bio_th,
  d.instructor_bio_en, d.instructor_links, d.has_certificate, d.source_url, d.intro_video_url,
  d.intro_video_duration, d.intro_video_is_external`;

// MySQL decimals (`priceAmount`, `rating`) keep the driver's string form.
function mapCourse(row) {
  return {
    courseId: row.id,
    publicId: row.public_id,
    categoryId: row.category_id,
    communityId: row.community_id,
    deliveryType: row.delivery_type,
    titleTh: row.title_th,
    titleEn: row.title_en,
    summaryTh: row.summary_th,
    summaryEn: row.summary_en,
    level: row.level,
    isFeatured: Boolean(row.is_featured),
    isPublished: Boolean(row.is_published),
    sortOrder: row.sort_order,
    priceAmount: row.price_amount,
    currency: row.currency,
    rating: row.rating,
    durationHours: row.duration_hours,
    durationMinutes: row.duration_minutes,
    sessionCount: row.session_count,
    durationLabel: row.duration_label,
    outlineKind: row.outline_kind,
    categorySlug: row.category_slug,
    categoryNameTh: row.category_name_th,
    categoryNameEn: row.category_name_en,
    communitySlug: row.community_slug ?? null,
    communityNameTh: row.community_name_th ?? null,
    communityNameEn: row.community_name_en ?? null
  };
}

function mapDetail(row) {
  return {
    ...mapCourse(row),
    thumbnailImageId: row.thumbnail_image_id ?? null,
    bannerImageId: row.banner_image_id ?? null,
    fullDescriptionTh: row.full_description_th ?? null,
    fullDescriptionEn: row.full_description_en ?? null,
    prerequisitesTh: row.prerequisites_th ?? null,
    prerequisitesEn: row.prerequisites_en ?? null,
    requirementsTh: row.requirements_th ?? null,
    requirementsEn: row.requirements_en ?? null,
    learningObjectives: row.learning_objectives ?? null,
    instructorNameTh: row.instructor_name_th ?? null,
    instructorNameEn: row.instructor_name_en ?? null,
    instructorTitleTh: row.instructor_title_th ?? null,
    instructorTitleEn: row.instructor_title_en ?? null,
    instructorAffiliation: row.instructor_affiliation ?? null,
    instructorBioTh: row.instructor_bio_th ?? null,
    instructorBioEn: row.instructor_bio_en ?? null,
    instructorLinks: row.instructor_links ?? null,
    hasCertificate: Boolean(row.has_certificate),
    sourceUrl: row.source_url ?? null,
    introVideoUrl: row.intro_video_url ?? null,
    introVideoDuration: row.intro_video_duration ?? null,
    introVideoIsExternal: Boolean(row.intro_video_is_external)
  };
}

// The published list; `language` filters through course_languages, `cuOnly` keeps courses that no
// community owns. Filters left undefined (or null) are not applied.
async function listPublic(
  { limit, offset, categorySlug, communitySlug, level, featured, language, cuOnly },
  { tx } = {}
) {
  const database = tx || pool;
  const conditions = [PUBLIC_COURSE_SQL];
  const values = [];
  if (categorySlug != null) {
    conditions.push('cat.slug = ?');
    values.push(categorySlug);
  }
  if (communitySlug != null) {
    conditions.push('com.slug = ?');
    values.push(communitySlug);
  }
  if (level != null) {
    conditions.push('c.level = ?');
    values.push(level);
  }
  if (featured != null) {
    conditions.push('c.is_featured = ?');
    values.push(featured ? 1 : 0);
  }
  if (language != null) {
    conditions.push(
      'EXISTS (SELECT 1 FROM course_languages cl WHERE cl.course_id = c.id AND cl.language_code = ?)'
    );
    values.push(language);
  }
  if (cuOnly) conditions.push('c.community_id IS NULL');
  const [rows] = await database.execute(
    `SELECT ${COURSE_COLUMNS}, d.has_certificate, d.learning_objectives
     FROM courses c ${PUBLIC_COURSE_JOINS}
     LEFT JOIN course_details d ON d.course_id = c.id
     WHERE ${conditions.join(' AND ')}
     ORDER BY cat.sort_order, cat.id, c.sort_order, c.id LIMIT ? OFFSET ?`,
    [...values, String(limit), String(offset)]
  );
  // A list item also carries the two detail fields its card shows.
  return rows.map((row) => ({
    ...mapCourse(row),
    hasCertificate: Boolean(row.has_certificate),
    learningObjectives: row.learning_objectives ?? null
  }));
}

async function findPublicByPublicId(publicId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${COURSE_COLUMNS}, ${DETAIL_COLUMNS}
     FROM courses c ${PUBLIC_COURSE_JOINS}
     LEFT JOIN course_details d ON d.course_id = c.id
     WHERE ${PUBLIC_COURSE_SQL} AND c.public_id = ?`,
    [publicId]
  );
  return rows[0] ? mapDetail(rows[0]) : null;
}

async function listLanguages(courseIds, { tx } = {}) {
  if (courseIds.length === 0) return [];
  const database = tx || pool;
  const placeholders = courseIds.map(() => '?').join(', ');
  const [rows] = await database.execute(
    `SELECT course_id, language_code FROM course_languages
     WHERE course_id IN (${placeholders}) ORDER BY course_id, sort_order, language_code`,
    courseIds
  );
  return rows.map((row) => ({ courseId: row.course_id, languageCode: row.language_code }));
}

// `outlineKind` says which child table counts: sections for a full course, items for a mini course.
// Null when the course does not exist.
async function countPublishedChildren(courseId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT c.outline_kind,
       (SELECT COUNT(*) FROM course_sections s WHERE s.course_id = c.id AND s.is_published = 1) AS sections,
       (SELECT COUNT(*) FROM course_mini_contents m WHERE m.course_id = c.id AND m.is_published = 1) AS items
     FROM courses c WHERE c.id = ?`,
    [courseId]
  );
  if (!rows[0]) return null;
  const outlineKind = rows[0].outline_kind;
  return {
    outlineKind,
    publishedChildren: Number(outlineKind === 'mini' ? rows[0].items : rows[0].sections)
  };
}

async function insert(data, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'INSERT INTO courses (public_id, category_id, community_id, delivery_type, title_th, title_en, ' +
      'summary_th, summary_en, level, is_featured, is_published, sort_order, price_amount, currency, ' +
      'duration_hours, duration_minutes, session_count, duration_label) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      data.publicId,
      data.categoryId ?? null,
      data.communityId ?? null,
      data.deliveryType,
      data.titleTh ?? null,
      data.titleEn ?? null,
      data.summaryTh ?? null,
      data.summaryEn ?? null,
      data.level ?? null,
      data.isFeatured ? 1 : 0,
      data.isPublished ? 1 : 0,
      data.sortOrder ?? 0,
      data.priceAmount ?? null,
      data.currency ?? 'THB',
      data.durationHours ?? null,
      data.durationMinutes ?? null,
      data.sessionCount ?? null,
      data.durationLabel ?? null
    ]
  );
  return result.insertId;
}

async function findIdsByPublicIds(publicIds, { tx } = {}) {
  const ids = new Map();
  if (publicIds.length === 0) return ids;
  const database = tx || pool;
  const placeholders = publicIds.map(() => '?').join(', ');
  const [rows] = await database.execute(
    `SELECT id, public_id FROM courses WHERE public_id IN (${placeholders})`,
    publicIds
  );
  for (const row of rows) ids.set(row.public_id, row.id);
  return ids;
}

// JSON columns take a JSON string.
function jsonOrNull(value) {
  return value == null ? null : JSON.stringify(value);
}

async function insertDetails(data, { tx } = {}) {
  const database = tx || pool;
  await database.execute(
    'INSERT INTO course_details (course_id, thumbnail_image_id, banner_image_id, full_description_th, ' +
      'full_description_en, prerequisites_th, prerequisites_en, requirements_th, requirements_en, ' +
      'learning_objectives, instructor_name_th, instructor_name_en, instructor_title_th, ' +
      'instructor_title_en, instructor_affiliation, instructor_bio_th, instructor_bio_en, ' +
      'instructor_links, has_certificate, source_url, intro_video_url, intro_video_duration, ' +
      'intro_video_is_external) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      data.courseId,
      data.thumbnailImageId ?? null,
      data.bannerImageId ?? null,
      data.fullDescriptionTh ?? null,
      data.fullDescriptionEn ?? null,
      data.prerequisitesTh ?? null,
      data.prerequisitesEn ?? null,
      data.requirementsTh ?? null,
      data.requirementsEn ?? null,
      jsonOrNull(data.learningObjectives),
      data.instructorNameTh ?? null,
      data.instructorNameEn ?? null,
      data.instructorTitleTh ?? null,
      data.instructorTitleEn ?? null,
      data.instructorAffiliation ?? null,
      data.instructorBioTh ?? null,
      data.instructorBioEn ?? null,
      jsonOrNull(data.instructorLinks),
      data.hasCertificate ? 1 : 0,
      data.sourceUrl ?? null,
      data.introVideoUrl ?? null,
      data.introVideoDuration ?? null,
      data.introVideoIsExternal ? 1 : 0
    ]
  );
}

// The position in `codes` becomes the display order.
async function insertLanguages(courseId, codes, { tx } = {}) {
  if (codes.length === 0) return;
  const database = tx || pool;
  const rows = codes.map(() => '(?, ?, ?)').join(', ');
  await database.execute(
    `INSERT INTO course_languages (course_id, language_code, sort_order) VALUES ${rows}`,
    codes.flatMap((code, index) => [courseId, code, index])
  );
}

module.exports = {
  PUBLIC_COURSE_SQL,
  PUBLIC_COURSE_JOINS,
  listPublic,
  findPublicByPublicId,
  listLanguages,
  countPublishedChildren,
  insert,
  findIdsByPublicIds,
  insertDetails,
  insertLanguages
};
