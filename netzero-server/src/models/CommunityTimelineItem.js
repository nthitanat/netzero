const { pool } = require('../config/database');
const { denseOrderStatement } = require('../utils/denseOrder');

const COLUMNS =
  'id, community_id, period_label, title_th, title_en, description_th, description_en, image_id, ' +
  'display_position, created_at, updated_at';
const UPDATE_COLUMNS = Object.freeze({
  periodLabel: 'period_label',
  titleTh: 'title_th',
  titleEn: 'title_en',
  descriptionTh: 'description_th',
  descriptionEn: 'description_en',
  imageId: 'image_id'
});

function mapItem(row) {
  return {
    id: row.id,
    communityId: row.community_id,
    periodLabel: row.period_label,
    titleTh: row.title_th,
    titleEn: row.title_en,
    descriptionTh: row.description_th,
    descriptionEn: row.description_en,
    imageId: row.image_id,
    displayPosition: row.display_position,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// Timeline items are all public; `publicOnly` is accepted so the three item models share a shape.
async function list(communityId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${COLUMNS} FROM community_timeline_items WHERE community_id = ?
     ORDER BY display_position, id`,
    [communityId]
  );
  return rows.map(mapItem);
}

async function findById({ communityId, id }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${COLUMNS} FROM community_timeline_items WHERE community_id = ? AND id = ?`,
    [communityId, id]
  );
  return rows[0] ? mapItem(rows[0]) : null;
}

// Appends after the current last position.
async function insert(
  { communityId, periodLabel, titleTh, titleEn, descriptionTh, descriptionEn, imageId },
  { tx } = {}
) {
  const database = tx || pool;
  const [result] = await database.execute(
    'INSERT INTO community_timeline_items (community_id, period_label, title_th, title_en, ' +
      'description_th, description_en, image_id, display_position) ' +
      'SELECT ?, ?, ?, ?, ?, ?, ?, COALESCE(MAX(display_position), 0) + 1 ' +
      'FROM community_timeline_items WHERE community_id = ?',
    [
      communityId,
      periodLabel,
      titleTh,
      titleEn ?? null,
      descriptionTh ?? null,
      descriptionEn ?? null,
      imageId ?? null,
      communityId
    ]
  );
  return result.insertId;
}

async function update({ communityId, id, updates }, { tx } = {}) {
  const database = tx || pool;
  const fields = Object.entries(updates).filter(([name]) => UPDATE_COLUMNS[name]);
  if (fields.length === 0) return false;
  const [result] = await database.execute(
    `UPDATE community_timeline_items SET ${fields.map(([name]) => `${UPDATE_COLUMNS[name]} = ?`).join(', ')}
     WHERE community_id = ? AND id = ?`,
    [...fields.map(([, value]) => value ?? null), communityId, id]
  );
  return result.affectedRows > 0;
}

async function deleteById({ communityId, id }, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'DELETE FROM community_timeline_items WHERE community_id = ? AND id = ?',
    [communityId, id]
  );
  return result.affectedRows > 0;
}

// Positions become 1..n in the given order; the service has already checked the id set.
async function reorder({ communityId, ids }, { tx } = {}) {
  if (ids.length === 0) return;
  const database = tx || pool;
  const { sql, values } = denseOrderStatement({
    table: 'community_timeline_items',
    communityId,
    ids
  });
  await database.execute(sql, values);
}

module.exports = { list, findById, insert, update, deleteById, reorder };
