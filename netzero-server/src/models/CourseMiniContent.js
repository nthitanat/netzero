const { pool } = require('../config/database');

async function listPublished(courseId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT id, position, content_type, video_provider, video_key, video_thumbnail_image_id,
       duration_label, body_th, body_en
     FROM course_mini_contents WHERE course_id = ? AND is_published = 1 ORDER BY position`,
    [courseId]
  );
  return rows.map((row) => ({
    contentId: row.id,
    position: row.position,
    contentType: row.content_type,
    videoProvider: row.video_provider,
    videoKey: row.video_key,
    videoThumbnailImageId: row.video_thumbnail_image_id,
    durationLabel: row.duration_label,
    bodyTh: row.body_th,
    bodyEn: row.body_en
  }));
}

async function insert(
  {
    courseId,
    position,
    contentType,
    videoProvider,
    videoKey,
    videoThumbnailImageId,
    durationLabel,
    bodyTh,
    bodyEn,
    isPublished
  },
  { tx } = {}
) {
  const database = tx || pool;
  const [result] = await database.execute(
    'INSERT INTO course_mini_contents (course_id, position, content_type, video_provider, video_key, ' +
      'video_thumbnail_image_id, duration_label, body_th, body_en, is_published) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      courseId,
      position,
      contentType,
      videoProvider ?? null,
      videoKey ?? null,
      videoThumbnailImageId ?? null,
      durationLabel ?? null,
      bodyTh ?? null,
      bodyEn ?? null,
      isPublished ? 1 : 0
    ]
  );
  return result.insertId;
}

module.exports = { listPublished, insert };
