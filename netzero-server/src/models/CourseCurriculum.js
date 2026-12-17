const { pool } = require('../config/database');

// Published sections with their published lessons. A published lesson under an unpublished
// section is left out with it. The caller has already decided the course itself is visible.
async function listPublished(courseId, { tx } = {}) {
  const database = tx || pool;
  const [sections] = await database.execute(
    `SELECT id, section_key, title_th, title_en, duration_label, sort_order
     FROM course_sections WHERE course_id = ? AND is_published = 1 ORDER BY sort_order, id`,
    [courseId]
  );
  if (sections.length === 0) return [];
  const [lessons] = await database.execute(
    `SELECT l.id, l.section_id, l.lesson_key, l.title_th, l.title_en, l.lesson_type,
       l.duration_label, l.is_preview, l.sort_order
     FROM course_lessons l JOIN course_sections s ON s.id = l.section_id
     WHERE l.course_id = ? AND l.is_published = 1 AND s.is_published = 1
     ORDER BY l.sort_order, l.id`,
    [courseId]
  );
  const bySection = new Map(sections.map((row) => [row.id, []]));
  for (const row of lessons) {
    // The join already drops lessons of an unpublished section; a section missing from this
    // snapshot is skipped rather than thrown on.
    if (!bySection.has(row.section_id)) continue;
    bySection.get(row.section_id).push({
      lessonId: row.id,
      lessonKey: row.lesson_key,
      titleTh: row.title_th,
      titleEn: row.title_en,
      lessonType: row.lesson_type,
      durationLabel: row.duration_label,
      isPreview: Boolean(row.is_preview),
      sortOrder: row.sort_order
    });
  }
  return sections.map((row) => ({
    sectionId: row.id,
    sectionKey: row.section_key,
    titleTh: row.title_th,
    titleEn: row.title_en,
    durationLabel: row.duration_label,
    sortOrder: row.sort_order,
    lessons: bySection.get(row.id)
  }));
}

async function insertSection(
  { courseId, sectionKey, titleTh, titleEn, durationLabel, sortOrder, isPublished },
  { tx } = {}
) {
  const database = tx || pool;
  const [result] = await database.execute(
    'INSERT INTO course_sections (course_id, section_key, title_th, title_en, duration_label, ' +
      'sort_order, is_published) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      courseId,
      sectionKey,
      titleTh ?? null,
      titleEn ?? null,
      durationLabel ?? null,
      sortOrder ?? 0,
      isPublished ? 1 : 0
    ]
  );
  return result.insertId;
}

async function insertLesson(
  {
    courseId,
    sectionId,
    lessonKey,
    titleTh,
    titleEn,
    lessonType,
    durationLabel,
    isPreview,
    sortOrder,
    isPublished
  },
  { tx } = {}
) {
  const database = tx || pool;
  const [result] = await database.execute(
    'INSERT INTO course_lessons (course_id, section_id, lesson_key, title_th, title_en, lesson_type, ' +
      'duration_label, is_preview, sort_order, is_published) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      courseId,
      sectionId,
      lessonKey,
      titleTh ?? null,
      titleEn ?? null,
      lessonType,
      durationLabel ?? null,
      isPreview ? 1 : 0,
      sortOrder ?? 0,
      isPublished ? 1 : 0
    ]
  );
  return result.insertId;
}

module.exports = { listPublished, insertSection, insertLesson };
