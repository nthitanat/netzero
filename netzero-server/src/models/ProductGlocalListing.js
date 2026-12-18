const { pool } = require('../config/database');
const { parseCertifications } = require('../utils/productCertifications');

const LISTING_COLUMNS = `
  product_id, is_published, is_pinned, title_en, description_en, price_note_en, unit_en,
  materials_en, created_at, updated_at
`;

function requireTransaction(tx) {
  if (!tx || typeof tx.execute !== 'function') {
    throw new Error('Glocal listing writes require a transaction');
  }
}

function mapListing(row) {
  return {
    productId: row.product_id,
    isPublished: Boolean(row.is_published),
    isPinned: Boolean(row.is_pinned),
    titleEn: row.title_en,
    descriptionEn: row.description_en,
    priceNoteEn: row.price_note_en,
    unitEn: row.unit_en,
    materialsEn: row.materials_en,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function findByProductId(productId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${LISTING_COLUMNS} FROM product_glocal_listings WHERE product_id = ?`,
    [productId]
  );
  return rows[0] ? mapListing(rows[0]) : null;
}

const CATALOG_SELECT = `
  SELECT l.product_id, l.is_published, l.is_pinned, l.title_en, l.description_en,
    l.price_note_en, l.unit_en, l.materials_en, l.created_at, l.updated_at,
    p.title, p.description, p.price, p.stock_quantity, p.isRecommend, p.category,
    p.price_on_request, p.price_note_th, p.unit_th, p.materials_th, p.certifications,
    p.created_at AS product_created_at, c.id AS community_id, c.slug AS community_slug,
    c.name_th AS community_name_th, c.name_en AS community_name_en
  FROM product_glocal_listings l
  JOIN products p ON p.id = l.product_id
  LEFT JOIN communities c ON c.id = p.community_id
  WHERE l.is_published = 1 AND (p.community_id IS NULL OR c.status = 'active')
`;

function mapCatalogRow(row) {
  return {
    product: {
      productId: row.product_id,
      title: row.title,
      description: row.description,
      price: row.price,
      stockQuantity: row.stock_quantity,
      isRecommended: Boolean(row.isRecommend),
      category: row.category,
      priceOnRequest: Boolean(row.price_on_request),
      priceNoteTh: row.price_note_th ?? null,
      unitTh: row.unit_th ?? null,
      materialsTh: row.materials_th ?? null,
      certifications: parseCertifications(row.certifications),
      createdAt: row.product_created_at
    },
    listing: mapListing(row),
    community: row.community_id
      ? {
          communityId: row.community_id,
          slug: row.community_slug,
          nameTh: row.community_name_th,
          nameEn: row.community_name_en
        }
      : null
  };
}

// Only published listings, of products with no community or an active one (P11).
async function findPublished(
  { communitySlug, category, isFeatured, limit, offset },
  { tx } = {}
) {
  const database = tx || pool;
  let filters = '';
  const values = [];
  if (communitySlug !== undefined) {
    filters += ' AND c.slug = ?';
    values.push(communitySlug);
  }
  if (category !== undefined) {
    filters += ' AND p.category = ?';
    values.push(category);
  }
  if (isFeatured !== undefined) {
    filters += ' AND p.isRecommend = ?';
    values.push(isFeatured ? 1 : 0);
  }
  const [rows] = await database.execute(
    `${CATALOG_SELECT}${filters}
     ORDER BY l.is_pinned DESC, p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`,
    [...values, String(limit), String(offset)]
  );
  return rows.map(mapCatalogRow);
}

async function findPublishedById(productId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(`${CATALOG_SELECT} AND p.id = ?`, [productId]);
  return rows[0] ? mapCatalogRow(rows[0]) : null;
}

async function upsert({ productId, listing }, { tx } = {}) {
  requireTransaction(tx);
  await tx.execute(
    `
    INSERT INTO product_glocal_listings (
      product_id, is_published, is_pinned, title_en, description_en, price_note_en, unit_en,
      materials_en
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?) AS next
    ON DUPLICATE KEY UPDATE
      is_published = next.is_published, is_pinned = next.is_pinned,
      title_en = next.title_en, description_en = next.description_en,
      price_note_en = next.price_note_en, unit_en = next.unit_en,
      materials_en = next.materials_en
  `,
    [
      productId,
      listing.isPublished ? 1 : 0,
      listing.isPinned ? 1 : 0,
      listing.titleEn ?? null,
      listing.descriptionEn ?? null,
      listing.priceNoteEn ?? null,
      listing.unitEn ?? null,
      listing.materialsEn ?? null
    ]
  );
}

async function unpublishByProductId(productId, { tx } = {}) {
  requireTransaction(tx);
  await tx.execute('UPDATE product_glocal_listings SET is_published = 0 WHERE product_id = ?', [
    productId
  ]);
}

module.exports = {
  mapListing,
  findByProductId,
  findPublished,
  findPublishedById,
  upsert,
  unpublishByProductId
};
