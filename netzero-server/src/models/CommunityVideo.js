const { pool } = require('../config/database');
const { denseOrderStatement } = require('../utils/denseOrder');

const COLUMNS =
  'id, community_id, provider, video_key, title_th, title_en, thumbnail_image_id, display_position, ' +
  'created_at, updated_at';
const UPDATE_COLUMNS = Object.freeze({
  videoKey: 'video_key',
  titleTh: 'title_th',
  titleEn: 'title_en',
  thumbnailImageId: 'thumbnail_image_id'
});

function mapVideo(row) {
  return {
    id: row.id,
    communityId: row.community_id,
    provider: row.provider,
    videoKey: row.video_key,
    titleTh: row.title_th,
    titleEn: row.title_en,
    thumbnailImageId: row.thumbnail_image_id,
    displayPosition: row.display_position,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// Videos are all public; `publicOnly` is accepted so the three item models share a shape.
async function list(communityId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${COLUMNS} FROM community_videos WHERE community_id = ? ORDER BY display_position, id`,
    [communityId]
  );
  return rows.map(mapVideo);
}

async function findById({ communityId, id }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${COLUMNS} FROM community_videos WHERE community_id = ? AND id = ?`,
    [communityId, id]
  );
  return rows[0] ? mapVideo(rows[0]) : null;
}

// Appends after the current last position.
async function insert({ communityId, videoKey, titleTh, titleEn, thumbnailImageId }, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'INSERT INTO community_videos (community_id, provider, video_key, title_th, title_en, ' +
      'thumbnail_image_id, display_position) ' +
      "SELECT ?, 'youtube', ?, ?, ?, ?, COALESCE(MAX(display_position), 0) + 1 " +
      'FROM community_videos WHERE community_id = ?',
    [communityId, videoKey, titleTh, titleEn ?? null, thumbnailImageId ?? null, communityId]
  );
  return result.insertId;
}

async function update({ communityId, id, updates }, { tx } = {}) {
  const database = tx || pool;
  const fields = Object.entries(updates).filter(([name]) => UPDATE_COLUMNS[name]);
  if (fields.length === 0) return false;
  const [result] = await database.execute(
    `UPDATE community_videos SET ${fields.map(([name]) => `${UPDATE_COLUMNS[name]} = ?`).join(', ')}
     WHERE community_id = ? AND id = ?`,
    [...fields.map(([, value]) => value ?? null), communityId, id]
  );
  return result.affectedRows > 0;
}

async function deleteById({ communityId, id }, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'DELETE FROM community_videos WHERE community_id = ? AND id = ?',
    [communityId, id]
  );
  return result.affectedRows > 0;
}

// Positions become 1..n in the given order; the service has already checked the id set.
async function reorder({ communityId, ids }, { tx } = {}) {
  if (ids.length === 0) return;
  const database = tx || pool;
  const { sql, values } = denseOrderStatement({ table: 'community_videos', communityId, ids });
  await database.execute(sql, values);
}

module.exports = { list, findById, insert, update, deleteById, reorder };
