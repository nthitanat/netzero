const { pool } = require('../config/database');
const Community = require('./Community');

const LOCKS = Object.freeze({ share: ' FOR SHARE', update: ' FOR UPDATE' });
const PROFILE_COLUMNS = `
  p.community_id, p.tagline_th, p.tagline_en, p.story_th, p.story_en, p.story_details_th,
  p.story_details_en, p.schedule_th, p.schedule_en, p.established_year, p.registration_open,
  p.glocal_status, p.published_at, p.published_by, p.is_featured, p.glocal_order, p.version,
  p.updated_by, p.created_at, p.updated_at
`;
const UPDATE_COLUMNS = Object.freeze({
  taglineTh: 'tagline_th',
  taglineEn: 'tagline_en',
  storyTh: 'story_th',
  storyEn: 'story_en',
  storyDetailsTh: 'story_details_th',
  storyDetailsEn: 'story_details_en',
  scheduleTh: 'schedule_th',
  scheduleEn: 'schedule_en',
  establishedYear: 'established_year',
  registrationOpen: 'registration_open'
});

function lockSuffix(lock, tx) {
  if (!lock) return '';
  if (!LOCKS[lock]) throw new Error('Unsupported profile lock');
  if (!tx || typeof tx.execute !== 'function') {
    throw new Error('Profile lock requires a transaction');
  }
  return LOCKS[lock];
}

function mapProfile(row) {
  return {
    communityId: row.community_id,
    taglineTh: row.tagline_th,
    taglineEn: row.tagline_en,
    storyTh: row.story_th,
    storyEn: row.story_en,
    storyDetailsTh: row.story_details_th,
    storyDetailsEn: row.story_details_en,
    scheduleTh: row.schedule_th,
    scheduleEn: row.schedule_en,
    establishedYear: row.established_year,
    registrationOpen: Boolean(row.registration_open),
    glocalStatus: row.glocal_status,
    publishedAt: row.published_at,
    publishedBy: row.published_by,
    isFeatured: Boolean(row.is_featured),
    glocalOrder: row.glocal_order,
    version: row.version,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// The published queries join both tables; the community's timestamps are aliased apart.
function mapPublished(row) {
  return {
    community: Community.mapCommunity({
      ...row,
      id: row.community_id,
      created_at: row.community_created_at,
      updated_at: row.community_updated_at
    }),
    profile: mapProfile(row)
  };
}

const PUBLISHED_SELECT = `
  SELECT ${PROFILE_COLUMNS}, c.slug, c.name_th, c.name_en, c.type, c.region, c.province, c.status,
    c.created_at AS community_created_at, c.updated_at AS community_updated_at
  FROM community_profiles p JOIN communities c ON c.id = p.community_id
  WHERE c.status = 'active' AND p.glocal_status = 'published'`;

async function findByCommunityId(communityId, { tx, lock } = {}) {
  const suffix = lockSuffix(lock, tx);
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${PROFILE_COLUMNS} FROM community_profiles p WHERE p.community_id = ?${suffix}`,
    [communityId]
  );
  return rows[0] ? mapProfile(rows[0]) : null;
}

// A no-op when the profile already exists, so community creation and backfills can both call it.
async function insertDefault(communityId, { tx } = {}) {
  const database = tx || pool;
  await database.execute(
    'INSERT INTO community_profiles (community_id) VALUES (?) ' +
      'ON DUPLICATE KEY UPDATE community_id = community_id',
    [communityId]
  );
}

// Optimistic concurrency: the write happens only while the stored version is still the one read.
async function update({ communityId, expectedVersion, updates, updatedBy }, { tx } = {}) {
  const database = tx || pool;
  const fields = Object.entries(updates).filter(([name]) => UPDATE_COLUMNS[name]);
  const assignments = fields.map(([name]) => `${UPDATE_COLUMNS[name]} = ?`);
  const values = fields.map(([name, value]) => {
    if (name === 'registrationOpen') return value ? 1 : 0;
    return value ?? null;
  });
  const [result] = await database.execute(
    `UPDATE community_profiles SET ${[...assignments, 'updated_by = ?', 'version = version + 1'].join(', ')}
     WHERE community_id = ? AND version = ?`,
    [...values, updatedBy ?? null, communityId, expectedVersion]
  );
  return result.affectedRows > 0;
}

// Publication fields are separate from content edits and do not change `version`. Fields left
// undefined keep their value. Column order matters: MySQL applies assignments left to right.
async function setGlocal(
  { communityId, glocalStatus, isFeatured, glocalOrder, actorId },
  { tx } = {}
) {
  const database = tx || pool;
  const status = glocalStatus ?? null;
  const [result] = await database.execute(
    `UPDATE community_profiles SET
       published_at = CASE WHEN ? = 'published' AND glocal_status <> 'published' THEN CURRENT_TIMESTAMP
         WHEN ? = 'draft' THEN NULL ELSE published_at END,
       published_by = CASE WHEN ? = 'published' AND glocal_status <> 'published' THEN ?
         WHEN ? = 'draft' THEN NULL ELSE published_by END,
       glocal_status = COALESCE(?, glocal_status),
       is_featured = COALESCE(?, is_featured),
       glocal_order = COALESCE(?, glocal_order)
     WHERE community_id = ?`,
    [
      status,
      status,
      status,
      actorId ?? null,
      status,
      status,
      isFeatured === undefined || isFeatured === null ? null : isFeatured ? 1 : 0,
      glocalOrder ?? null,
      communityId
    ]
  );
  return result.affectedRows > 0;
}

async function findPublished({ limit, offset }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `${PUBLISHED_SELECT} ORDER BY p.glocal_order, p.community_id LIMIT ? OFFSET ?`,
    [String(limit), String(offset)]
  );
  return rows.map(mapPublished);
}

async function findPublishedBySlug(slug, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(`${PUBLISHED_SELECT} AND c.slug = ?`, [slug]);
  return rows[0] ? mapPublished(rows[0]) : null;
}

module.exports = {
  findByCommunityId,
  insertDefault,
  update,
  setGlocal,
  findPublished,
  findPublishedBySlug
};
