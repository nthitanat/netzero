const { pool } = require('../config/database');
const { PUBLIC_COURSE_SQL, PUBLIC_COURSE_JOINS } = require('./Course');

const IMAGE_COLUMNS = `
  ci.id, ci.course_id, ci.role, ci.display_position, ci.relative_path, ci.mime_type, ci.size_bytes,
  ci.width, ci.height, ci.alt_th, ci.alt_en, ci.version, ci.uploaded_by`;

function mapImage(row) {
  return {
    imageId: row.id,
    courseId: row.course_id,
    role: row.role,
    displayPosition: row.display_position,
    relativePath: row.relative_path,
    mimetype: row.mime_type,
    size: row.size_bytes,
    width: row.width,
    height: row.height,
    altTh: row.alt_th,
    altEn: row.alt_en,
    version: row.version,
    uploadedBy: row.uploaded_by
  };
}

// Every image of the given courses in one query. The caller passes IDs it already found public.
async function findForCourses(courseIds, { tx } = {}) {
  if (courseIds.length === 0) return [];
  const database = tx || pool;
  const placeholders = courseIds.map(() => '?').join(', ');
  const [rows] = await database.execute(
    `SELECT ${IMAGE_COLUMNS} FROM course_images ci
     WHERE ci.course_id IN (${placeholders})
     ORDER BY ci.course_id, ci.role, ci.display_position, ci.id`,
    courseIds
  );
  return rows.map(mapImage);
}

// The image row only while its course is public (K14); otherwise null.
async function findPublic({ courseId, imageId }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${IMAGE_COLUMNS} FROM course_images ci
     JOIN courses c ON c.id = ci.course_id ${PUBLIC_COURSE_JOINS}
     WHERE ci.course_id = ? AND ci.id = ? AND ${PUBLIC_COURSE_SQL}`,
    [courseId, imageId]
  );
  return rows[0] ? mapImage(rows[0]) : null;
}

async function insert(
  {
    courseId,
    role,
    displayPosition,
    relativePath,
    mimetype,
    size,
    width,
    height,
    altTh,
    altEn,
    uploadedBy
  },
  { tx } = {}
) {
  const database = tx || pool;
  const [result] = await database.execute(
    'INSERT INTO course_images (course_id, role, display_position, relative_path, mime_type, ' +
      'size_bytes, width, height, alt_th, alt_en, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      courseId,
      role,
      displayPosition ?? null,
      relativePath,
      mimetype,
      size,
      width ?? null,
      height ?? null,
      altTh ?? null,
      altEn ?? null,
      uploadedBy ?? null
    ]
  );
  return result.insertId;
}

module.exports = { findForCourses, findPublic, insert };
