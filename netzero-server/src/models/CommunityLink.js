const { pool } = require('../config/database');
const { denseOrderStatement } = require('../utils/denseOrder');

const COLUMNS =
  'id, community_id, kind, value, label_th, label_en, is_public, display_position, created_at, updated_at';
const UPDATE_COLUMNS = Object.freeze({
  kind: 'kind',
  value: 'value',
  labelTh: 'label_th',
  labelEn: 'label_en',
  isPublic: 'is_public'
});

function mapLink(row) {
  return {
    id: row.id,
    communityId: row.community_id,
    kind: row.kind,
    value: row.value,
    labelTh: row.label_th,
    labelEn: row.label_en,
    isPublic: Boolean(row.is_public),
    displayPosition: row.display_position,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function list(communityId, { tx, publicOnly = false } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${COLUMNS} FROM community_links WHERE community_id = ?${publicOnly ? ' AND is_public = 1' : ''}
     ORDER BY display_position, id`,
    [communityId]
  );
  return rows.map(mapLink);
}

async function findById({ communityId, id }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${COLUMNS} FROM community_links WHERE community_id = ? AND id = ?`,
    [communityId, id]
  );
  return rows[0] ? mapLink(rows[0]) : null;
}

// Appends after the current last position. A link is public unless the caller says otherwise.
async function insert(
  { communityId, kind, value, labelTh, labelEn, isPublic = true },
  { tx } = {}
) {
  const database = tx || pool;
  const [result] = await database.execute(
    'INSERT INTO community_links (community_id, kind, value, label_th, label_en, is_public, ' +
      'display_position) ' +
      'SELECT ?, ?, ?, ?, ?, ?, COALESCE(MAX(display_position), 0) + 1 ' +
      'FROM community_links WHERE community_id = ?',
    [communityId, kind, value, labelTh ?? null, labelEn ?? null, isPublic ? 1 : 0, communityId]
  );
  return result.insertId;
}

async function update({ communityId, id, updates }, { tx } = {}) {
  const database = tx || pool;
  const fields = Object.entries(updates).filter(([name]) => UPDATE_COLUMNS[name]);
  if (fields.length === 0) return false;
  const values = fields.map(([name, value]) =>
    name === 'isPublic' ? (value ? 1 : 0) : (value ?? null)
  );
  const [result] = await database.execute(
    `UPDATE community_links SET ${fields.map(([name]) => `${UPDATE_COLUMNS[name]} = ?`).join(', ')}
     WHERE community_id = ? AND id = ?`,
    [...values, communityId, id]
  );
  return result.affectedRows > 0;
}

async function deleteById({ communityId, id }, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'DELETE FROM community_links WHERE community_id = ? AND id = ?',
    [communityId, id]
  );
  return result.affectedRows > 0;
}

// Positions become 1..n in the given order; the service has already checked the id set.
async function reorder({ communityId, ids }, { tx } = {}) {
  if (ids.length === 0) return;
  const database = tx || pool;
  const { sql, values } = denseOrderStatement({ table: 'community_links', communityId, ids });
  await database.execute(sql, values);
}

module.exports = { list, findById, insert, update, deleteById, reorder };
