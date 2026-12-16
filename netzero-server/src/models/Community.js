const { pool } = require('../config/database');

const COMMUNITY_COLUMNS =
  'id, slug, name_th, name_en, type, region, province, status, created_at, updated_at';

function mapCommunity(row) {
  return {
    communityId: row.id,
    slug: row.slug,
    nameTh: row.name_th,
    nameEn: row.name_en,
    type: row.type,
    region: row.region,
    province: row.province,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function requireTransaction(tx) {
  if (!tx || typeof tx.execute !== 'function') {
    throw new Error('Community lock requires a transaction');
  }
}

async function findById(communityId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${COMMUNITY_COLUMNS} FROM communities WHERE id = ?`,
    [communityId]
  );
  return rows[0] ? mapCommunity(rows[0]) : null;
}

async function findBySlug(slug, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${COMMUNITY_COLUMNS} FROM communities WHERE slug = ?`,
    [slug]
  );
  return rows[0] ? mapCommunity(rows[0]) : null;
}

async function lockForShare(communityId, { tx } = {}) {
  requireTransaction(tx);
  const [rows] = await tx.execute(
    `SELECT ${COMMUNITY_COLUMNS} FROM communities WHERE id = ? FOR SHARE`,
    [communityId]
  );
  return rows[0] ? mapCommunity(rows[0]) : null;
}

const UPDATE_COLUMNS = Object.freeze({
  nameTh: 'name_th',
  nameEn: 'name_en',
  type: 'type',
  region: 'region',
  province: 'province',
  status: 'status'
});

async function findAll({ status, limit, offset }, { tx } = {}) {
  const database = tx || pool;
  const where = status === undefined ? '' : 'WHERE status = ?';
  const [rows] = await database.execute(
    `SELECT ${COMMUNITY_COLUMNS} FROM communities ${where} ORDER BY id LIMIT ? OFFSET ?`,
    [...(status === undefined ? [] : [status]), String(limit), String(offset)]
  );
  return rows.map(mapCommunity);
}

// O5: admins see every community, archived ones included, with its count of active heads.
async function findAllWithHeadCounts({ limit, offset }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${COMMUNITY_COLUMNS},
       (SELECT COUNT(*) FROM community_members cm JOIN users u ON u.id = cm.user_id
        WHERE cm.community_id = communities.id AND cm.role = 'head' AND u.isActive = 1)
         AS active_head_count
     FROM communities ORDER BY id LIMIT ? OFFSET ?`,
    [String(limit), String(offset)]
  );
  return rows.map((row) => ({
    ...mapCommunity(row),
    activeHeadCount: Number(row.active_head_count)
  }));
}

async function insert(community, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'INSERT INTO communities (slug, name_th, name_en, type, region, province) VALUES (?, ?, ?, ?, ?, ?)',
    [
      community.slug,
      community.nameTh,
      community.nameEn,
      community.type ?? 'community',
      community.region ?? null,
      community.province ?? null
    ]
  );
  return result.insertId;
}

// The slug is permanent: Glocal links and redirects depend on it.
async function updateById({ communityId, updates }, { tx } = {}) {
  const database = tx || pool;
  const fields = Object.entries(updates).filter(([name]) => UPDATE_COLUMNS[name]);
  if (fields.length === 0) return false;
  const assignments = fields.map(([name]) => `${UPDATE_COLUMNS[name]} = ?`).join(', ');
  const [result] = await database.execute(`UPDATE communities SET ${assignments} WHERE id = ?`, [
    ...fields.map(([, value]) => value ?? null),
    communityId
  ]);
  return result.affectedRows > 0;
}

module.exports = {
  mapCommunity,
  findById,
  findBySlug,
  findAll,
  findAllWithHeadCounts,
  lockForShare,
  insert,
  updateById
};
