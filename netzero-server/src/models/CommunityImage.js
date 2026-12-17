const { pool } = require('../config/database');
const { denseOrderStatement } = require('../utils/denseOrder');

const LOCKS = Object.freeze({ share: ' FOR SHARE', update: ' FOR UPDATE' });
const IMAGE_COLUMNS =
  'id, community_id, role, display_position, relative_path, mime_type, size_bytes, width, height, ' +
  'alt_th, alt_en, version, uploaded_by, created_at, updated_at';

function lockSuffix(lock, tx) {
  if (!lock) return '';
  if (!LOCKS[lock]) throw new Error('Unsupported image lock');
  if (!tx || typeof tx.execute !== 'function') throw new Error('Image lock requires a transaction');
  return LOCKS[lock];
}

function mapImage(row) {
  return {
    imageId: row.id,
    communityId: row.community_id,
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
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function insert(
  { communityId, role, displayPosition, relativePath, mimetype, size, width, height, uploadedBy },
  { tx } = {}
) {
  const database = tx || pool;
  const [result] = await database.execute(
    'INSERT INTO community_images (community_id, role, display_position, relative_path, mime_type, ' +
      'size_bytes, width, height, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      communityId,
      role,
      displayPosition ?? null,
      relativePath,
      mimetype,
      size,
      width ?? null,
      height ?? null,
      uploadedBy ?? null
    ]
  );
  return result.insertId;
}

// A new file for an existing row (a cover, a timeline image or a video thumbnail): the row keeps
// its id and alt text, and its version rises so the image URL changes. The caller retires the old
// file.
async function replaceFile(
  { communityId, imageId, relativePath, mimetype, size, width, height, uploadedBy },
  { tx } = {}
) {
  const database = tx || pool;
  const [result] = await database.execute(
    'UPDATE community_images SET relative_path = ?, mime_type = ?, size_bytes = ?, width = ?, ' +
      'height = ?, uploaded_by = ?, version = version + 1 WHERE community_id = ? AND id = ?',
    [
      relativePath,
      mimetype,
      size,
      width ?? null,
      height ?? null,
      uploadedBy ?? null,
      communityId,
      imageId
    ]
  );
  return result.affectedRows > 0;
}

async function findById({ communityId, imageId }, { tx, lock } = {}) {
  const suffix = lockSuffix(lock, tx);
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${IMAGE_COLUMNS} FROM community_images WHERE community_id = ? AND id = ?${suffix}`,
    [communityId, imageId]
  );
  return rows[0] ? mapImage(rows[0]) : null;
}

async function listForCommunity(communityId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${IMAGE_COLUMNS} FROM community_images WHERE community_id = ?
     ORDER BY role, display_position, id`,
    [communityId]
  );
  return rows.map(mapImage);
}

async function listGallery(communityId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${IMAGE_COLUMNS} FROM community_images WHERE community_id = ? AND role = 'gallery'
     ORDER BY display_position, id`,
    [communityId]
  );
  return rows.map(mapImage);
}

// One query for a page of communities; a community without a cover has no entry.
async function findCover(communityIds, { tx, lock } = {}) {
  if (communityIds.length === 0) return [];
  const suffix = lockSuffix(lock, tx);
  const database = tx || pool;
  const placeholders = communityIds.map(() => '?').join(', ');
  const [rows] = await database.execute(
    `SELECT ${IMAGE_COLUMNS} FROM community_images
     WHERE role = 'cover' AND community_id IN (${placeholders}) ORDER BY community_id${suffix}`,
    communityIds
  );
  return rows.map(mapImage);
}

async function nextGalleryPosition(communityId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    "SELECT COALESCE(MAX(display_position), 0) + 1 AS next FROM community_images WHERE community_id = ? AND role = 'gallery'",
    [communityId]
  );
  return Number(rows[0].next);
}

async function countGallery(communityId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    "SELECT COUNT(*) AS total FROM community_images WHERE community_id = ? AND role = 'gallery'",
    [communityId]
  );
  return Number(rows[0].total);
}

// Positions become 1..n in the given order; the service has already checked the id set.
async function reorderGallery({ communityId, imageIds }, { tx } = {}) {
  if (imageIds.length === 0) return;
  const database = tx || pool;
  const { sql, values } = denseOrderStatement({
    table: 'community_images',
    communityId,
    ids: imageIds,
    extraWhere: "AND role = 'gallery'"
  });
  await database.execute(sql, values);
}

async function updateAlt({ communityId, imageId, altTh, altEn }, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'UPDATE community_images SET alt_th = ?, alt_en = ? WHERE community_id = ? AND id = ?',
    [altTh ?? null, altEn ?? null, communityId, imageId]
  );
  return result.affectedRows > 0;
}

async function deleteById({ communityId, imageId }, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'DELETE FROM community_images WHERE community_id = ? AND id = ?',
    [communityId, imageId]
  );
  return result.affectedRows > 0;
}

module.exports = {
  insert,
  replaceFile,
  findById,
  listForCommunity,
  listGallery,
  findCover,
  nextGalleryPosition,
  countGallery,
  reorderGallery,
  updateAlt,
  deleteById
};
