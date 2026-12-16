const { pool } = require('../config/database');
const Community = require('./Community');

const SQL_ALIAS = /^[a-z]+$/;
const HEAD_COMMUNITIES_OF_USER =
  'SELECT cm.community_id FROM community_members cm ' +
  'JOIN users u ON u.id = cm.user_id AND u.isActive = 1 ' +
  "WHERE cm.user_id = ? AND cm.role = 'head'";

const MEMBER_LOCKS = Object.freeze({ share: ' FOR SHARE OF cm', update: ' FOR UPDATE OF cm' });
const PROFILE_COLUMNS = `
  cm.community_id, cm.user_id, cm.role, cm.show_on_glocal, cm.glocal_consent_by,
  cm.glocal_consent_at, cm.display_name_th, cm.display_name_en, cm.title_th, cm.title_en,
  cm.expertise, cm.photo_url, cm.display_order, cm.added_by, cm.joined_at,
  u.firstName, u.lastName, u.isActive
`;
const MEMBER_FROM = 'FROM community_members cm JOIN users u ON u.id = cm.user_id';
const UPDATE_COLUMNS = Object.freeze({
  role: 'role',
  showOnGlocal: 'show_on_glocal',
  glocalConsentBy: 'glocal_consent_by',
  glocalConsentAt: 'glocal_consent_at',
  displayNameTh: 'display_name_th',
  displayNameEn: 'display_name_en',
  titleTh: 'title_th',
  titleEn: 'title_en',
  expertise: 'expertise',
  photoUrl: 'photo_url',
  displayOrder: 'display_order'
});

// Locks only the membership rows, so a concurrent demotion or removal waits for the caller.
function lockSuffix(lock, tx) {
  if (!lock) return '';
  if (!MEMBER_LOCKS[lock]) throw new Error('Unsupported membership lock');
  if (!tx || typeof tx.execute !== 'function') {
    throw new Error('Membership lock requires a transaction');
  }
  return MEMBER_LOCKS[lock];
}

function mapMember(row) {
  return {
    communityId: row.community_id,
    userId: row.user_id,
    role: row.role,
    showOnGlocal: Boolean(row.show_on_glocal),
    glocalConsentBy: row.glocal_consent_by,
    glocalConsentAt: row.glocal_consent_at,
    displayNameTh: row.display_name_th,
    displayNameEn: row.display_name_en,
    titleTh: row.title_th,
    titleEn: row.title_en,
    expertise: row.expertise ?? [],
    photoUrl: row.photo_url,
    displayOrder: row.display_order,
    addedBy: row.added_by,
    joinedAt: row.joined_at,
    firstName: row.firstName,
    lastName: row.lastName,
    isActive: Boolean(row.isActive),
    ...(row.email !== undefined && { email: row.email })
  };
}

async function findRole({ communityId, userId }, { tx, lock } = {}) {
  const suffix = lockSuffix(lock, tx);
  const database = tx || pool;
  const [rows] = await database.execute(
    'SELECT cm.role FROM community_members cm ' +
      'JOIN users u ON u.id = cm.user_id AND u.isActive = 1 ' +
      'WHERE cm.community_id = ? AND cm.user_id = ?' +
      suffix,
    [communityId, userId]
  );
  return rows[0]?.role ?? null;
}

async function listHeadCommunityIds({ userId }, { tx, lock } = {}) {
  const suffix = lockSuffix(lock, tx);
  const database = tx || pool;
  const [rows] = await database.execute(HEAD_COMMUNITIES_OF_USER + suffix, [userId]);
  return rows.map((row) => row.community_id);
}

function checkedAlias(alias) {
  if (!SQL_ALIAS.test(alias)) throw new Error('Invalid SQL alias');
  return alias;
}

function managedProductCondition({ alias, userId }) {
  const table = checkedAlias(alias);
  return {
    clause: `(${table}.user_id = ? OR ${table}.community_id IN (${HEAD_COMMUNITIES_OF_USER}))`,
    values: [userId, userId]
  };
}

function managedEventCondition({ alias, userId }) {
  const table = checkedAlias(alias);
  return {
    clause: `(${table}.organizer_user_id = ? OR ${table}.community_id IN (${HEAD_COMMUNITIES_OF_USER}))`,
    values: [userId, userId]
  };
}

async function listForUser({ userId }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    'SELECT c.id, c.slug, c.name_th, c.name_en, c.type, c.region, c.province, c.status, ' +
      'c.created_at, c.updated_at, cm.role ' +
      'FROM community_members cm JOIN communities c ON c.id = cm.community_id ' +
      'WHERE cm.user_id = ? ORDER BY c.id',
    [userId]
  );
  return rows.map((row) => ({ community: Community.mapCommunity(row), role: row.role }));
}

async function listMembers({ communityId }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${PROFILE_COLUMNS}, u.email ${MEMBER_FROM}
     WHERE cm.community_id = ? ORDER BY cm.display_order, cm.user_id`,
    [communityId]
  );
  return rows.map(mapMember);
}

// Public members: active accounts shown on Glocal, without any account contact field.
async function listPublicMembers({ communityIds }, { tx } = {}) {
  if (communityIds.length === 0) return [];
  const database = tx || pool;
  const placeholders = communityIds.map(() => '?').join(', ');
  const [rows] = await database.execute(
    `SELECT ${PROFILE_COLUMNS} ${MEMBER_FROM}
     WHERE cm.community_id IN (${placeholders}) AND cm.show_on_glocal = 1 AND u.isActive = 1
     ORDER BY cm.community_id, cm.display_order, cm.user_id`,
    communityIds
  );
  return rows.map(mapMember);
}

async function findMember({ communityId, userId }, { tx, lock } = {}) {
  const suffix = lockSuffix(lock, tx);
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${PROFILE_COLUMNS}, u.email ${MEMBER_FROM}
     WHERE cm.community_id = ? AND cm.user_id = ?${suffix}`,
    [communityId, userId]
  );
  return rows[0] ? mapMember(rows[0]) : null;
}

async function insert({ communityId, userId, role, addedBy }, { tx } = {}) {
  const database = tx || pool;
  await database.execute(
    'INSERT INTO community_members (community_id, user_id, role, added_by) VALUES (?, ?, ?, ?)',
    [communityId, userId, role, addedBy]
  );
}

async function updateByKey({ communityId, userId, updates }, { tx } = {}) {
  const database = tx || pool;
  const fields = Object.entries(updates).filter(([name]) => UPDATE_COLUMNS[name]);
  if (fields.length === 0) return false;
  const assignments = fields.map(([name]) => `${UPDATE_COLUMNS[name]} = ?`).join(', ');
  const values = fields.map(([name, value]) => {
    if (name === 'expertise') return JSON.stringify(value ?? []);
    if (name === 'showOnGlocal') return value ? 1 : 0;
    return value ?? null;
  });
  const [result] = await database.execute(
    `UPDATE community_members SET ${assignments} WHERE community_id = ? AND user_id = ?`,
    [...values, communityId, userId]
  );
  return result.affectedRows > 0;
}

async function deleteByKey({ communityId, userId }, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'DELETE FROM community_members WHERE community_id = ? AND user_id = ?',
    [communityId, userId]
  );
  return result.affectedRows > 0;
}

// Locks every head row of the community in user order; member changes call this first.
async function lockActiveHeads({ communityId }, { tx } = {}) {
  lockSuffix('update', tx);
  const [rows] = await tx.execute(
    "SELECT cm.user_id FROM community_members cm WHERE cm.community_id = ? AND cm.role = 'head' " +
      'ORDER BY cm.user_id FOR UPDATE',
    [communityId]
  );
  if (rows.length === 0) return [];
  const placeholders = rows.map(() => '?').join(', ');
  const [active] = await tx.execute(
    `SELECT id FROM users WHERE isActive = 1 AND id IN (${placeholders}) ORDER BY id`,
    rows.map((row) => row.user_id)
  );
  return active.map((row) => row.id);
}

module.exports = {
  listForUser,
  listMembers,
  listPublicMembers,
  findMember,
  insert,
  updateByKey,
  deleteByKey,
  lockActiveHeads,
  findRole,
  listHeadCommunityIds,
  managedProductCondition,
  managedEventCondition
};
