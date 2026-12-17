const { pool } = require('../config/database');
const Community = require('./Community');

const SQL_ALIAS = /^[a-z]+$/;
const HEAD_COMMUNITIES_OF_USER =
  'SELECT cm.community_id FROM community_members cm ' +
  'JOIN users u ON u.id = cm.user_id AND u.isActive = 1 ' +
  "WHERE cm.user_id = ? AND cm.role = 'head'";

const MEMBER_LOCKS = Object.freeze({ share: ' FOR SHARE OF cm', update: ' FOR UPDATE OF cm' });
const PROFILE_COLUMNS = `
  cm.id, cm.community_id, cm.user_id, cm.role, cm.is_leader, cm.show_on_glocal,
  cm.glocal_consent_by, cm.glocal_consent_at, cm.display_name_th, cm.display_name_en, cm.title_th,
  cm.title_en, cm.occupation_th, cm.occupation_en, cm.expertise, cm.cu_alumni, cm.cu_details,
  cm.photo_image_id, cm.display_order, cm.added_by, cm.linked_by, cm.linked_at, cm.joined_at,
  u.firstName, u.lastName, u.isActive
`;
// A profile-only row has no account, so it joins no user.
const MEMBER_FROM = 'FROM community_members cm LEFT JOIN users u ON u.id = cm.user_id';
// Visible on the public page: the row is shown and its account, when there is one, is active.
const PUBLICLY_VISIBLE = 'cm.show_on_glocal = 1 AND (cm.user_id IS NULL OR u.isActive = 1)';
const toFlag = (value) => (value === null || value === undefined ? null : value ? 1 : 0);
const toJson = (value) => (value === null || value === undefined ? null : JSON.stringify(value));
// Column and value conversion of every field a caller may set on a row.
const FIELDS = Object.freeze({
  role: { column: 'role', convert: (value) => value },
  isLeader: { column: 'is_leader', convert: (value) => (value ? 1 : 0) },
  showOnGlocal: { column: 'show_on_glocal', convert: (value) => (value ? 1 : 0) },
  glocalConsentBy: { column: 'glocal_consent_by' },
  glocalConsentAt: { column: 'glocal_consent_at' },
  displayNameTh: { column: 'display_name_th' },
  displayNameEn: { column: 'display_name_en' },
  titleTh: { column: 'title_th' },
  titleEn: { column: 'title_en' },
  occupationTh: { column: 'occupation_th' },
  occupationEn: { column: 'occupation_en' },
  expertise: { column: 'expertise', convert: (value) => JSON.stringify(value ?? []) },
  cuAlumni: { column: 'cu_alumni', convert: toFlag },
  cuDetails: { column: 'cu_details', convert: toJson },
  photoImageId: { column: 'photo_image_id' },
  displayOrder: { column: 'display_order' }
});

function settableFields(values) {
  return Object.entries(values)
    .filter(([name]) => FIELDS[name])
    .map(([name, value]) => ({
      column: FIELDS[name].column,
      value: FIELDS[name].convert ? FIELDS[name].convert(value) : (value ?? null)
    }));
}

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
    memberId: row.id,
    communityId: row.community_id,
    userId: row.user_id,
    role: row.role,
    isLeader: Boolean(row.is_leader),
    showOnGlocal: Boolean(row.show_on_glocal),
    glocalConsentBy: row.glocal_consent_by,
    glocalConsentAt: row.glocal_consent_at,
    displayNameTh: row.display_name_th,
    displayNameEn: row.display_name_en,
    titleTh: row.title_th,
    titleEn: row.title_en,
    occupationTh: row.occupation_th,
    occupationEn: row.occupation_en,
    expertise: row.expertise ?? [],
    cuAlumni: row.cu_alumni === null ? null : Boolean(row.cu_alumni),
    cuDetails: row.cu_details ?? null,
    photoImageId: row.photo_image_id,
    displayOrder: row.display_order,
    addedBy: row.added_by,
    linkedBy: row.linked_by,
    linkedAt: row.linked_at,
    joinedAt: row.joined_at,
    firstName: row.firstName,
    lastName: row.lastName,
    // A profile-only row has no account to be active or not.
    isActive: row.user_id === null ? null : Boolean(row.isActive),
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
     WHERE cm.community_id = ? ORDER BY cm.display_order, cm.id`,
    [communityId]
  );
  return rows.map(mapMember);
}

// Public rows: shown on Glocal, with no account or an active one, and without any contact field.
async function listPublicMembers({ communityIds }, { tx } = {}) {
  if (communityIds.length === 0) return [];
  const database = tx || pool;
  const placeholders = communityIds.map(() => '?').join(', ');
  const [rows] = await database.execute(
    `SELECT ${PROFILE_COLUMNS} ${MEMBER_FROM}
     WHERE cm.community_id IN (${placeholders}) AND ${PUBLICLY_VISIBLE}
     ORDER BY cm.community_id, cm.display_order, cm.id`,
    communityIds
  );
  return rows.map(mapMember);
}

// The row that owns a person image, when that row is publicly visible; otherwise null.
async function findPublicPhoto({ communityId, imageId }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${PROFILE_COLUMNS} ${MEMBER_FROM}
     JOIN community_images ci ON ci.community_id = cm.community_id
       AND ci.id = cm.photo_image_id AND ci.role = 'person'
     WHERE cm.community_id = ? AND cm.photo_image_id = ? AND ${PUBLICLY_VISIBLE}
     ORDER BY cm.id LIMIT 1`,
    [communityId, imageId]
  );
  return rows[0] ? mapMember(rows[0]) : null;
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

async function findMemberById({ communityId, memberId }, { tx, lock } = {}) {
  const suffix = lockSuffix(lock, tx);
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${PROFILE_COLUMNS}, u.email ${MEMBER_FROM}
     WHERE cm.community_id = ? AND cm.id = ?${suffix}`,
    [communityId, memberId]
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

// An account member; returns the member id.
async function insertAccount({ communityId, userId, role, addedBy }, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'INSERT INTO community_members (community_id, user_id, role, added_by) VALUES (?, ?, ?, ?)',
    [communityId, userId, role, addedBy ?? null]
  );
  return result.insertId;
}

// A named person without an account; `profile` holds the camelCase profile fields.
async function insertProfile({ communityId, profile, addedBy }, { tx } = {}) {
  const database = tx || pool;
  const fields = settableFields(profile);
  const columns = ['community_id', 'added_by', ...fields.map((field) => field.column)];
  const [result] = await database.execute(
    `INSERT INTO community_members (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    [communityId, addedBy ?? null, ...fields.map((field) => field.value)]
  );
  return result.insertId;
}

async function updateRows(where, whereValues, updates, { tx } = {}) {
  const database = tx || pool;
  const fields = settableFields(updates);
  if (fields.length === 0) return false;
  const assignments = fields.map((field) => `${field.column} = ?`).join(', ');
  const [result] = await database.execute(
    `UPDATE community_members SET ${assignments} WHERE ${where}`,
    [...fields.map((field) => field.value), ...whereValues]
  );
  return result.affectedRows > 0;
}

function updateByKey({ communityId, userId, updates }, { tx } = {}) {
  return updateRows('community_id = ? AND user_id = ?', [communityId, userId], updates, { tx });
}

function updateById({ communityId, memberId, updates }, { tx } = {}) {
  return updateRows('community_id = ? AND id = ?', [communityId, memberId], updates, { tx });
}

async function deleteByKey({ communityId, userId }, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'DELETE FROM community_members WHERE community_id = ? AND user_id = ?',
    [communityId, userId]
  );
  return result.affectedRows > 0;
}

async function deleteById({ communityId, memberId }, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'DELETE FROM community_members WHERE community_id = ? AND id = ?',
    [communityId, memberId]
  );
  return result.affectedRows > 0;
}

// Attaches an account to a profile-only row; false when the row is gone or already has one.
async function linkAccount({ memberId, userId, linkedBy }, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'UPDATE community_members SET user_id = ?, linked_by = ?, linked_at = CURRENT_TIMESTAMP ' +
      'WHERE id = ? AND user_id IS NULL',
    [userId, linkedBy ?? null, memberId]
  );
  return result.affectedRows > 0;
}

// Detaches the account and keeps the profile; false when the row is gone or has no account.
async function unlinkAccount(memberId, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'UPDATE community_members SET user_id = NULL, linked_by = NULL, linked_at = NULL ' +
      'WHERE id = ? AND user_id IS NOT NULL',
    [memberId]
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
  findPublicPhoto,
  findMember,
  findMemberById,
  insert,
  insertAccount,
  insertProfile,
  updateByKey,
  updateById,
  deleteByKey,
  deleteById,
  linkAccount,
  unlinkAccount,
  lockActiveHeads,
  findRole,
  listHeadCommunityIds,
  managedProductCondition,
  managedEventCondition
};
