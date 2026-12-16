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

module.exports = { mapCommunity, findById, findBySlug, lockForShare };
