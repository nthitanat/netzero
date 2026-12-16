const { pool } = require('../config/database');

const LISTING_COLUMNS = `
  product_id, is_published, is_pinned, title_en, description_en, glocal_category, unit,
  price_on_request, price_note_th, price_note_en, materials_th, materials_en,
  certifications, created_at, updated_at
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
    glocalCategory: row.glocal_category,
    unit: row.unit,
    isPriceOnRequest: Boolean(row.price_on_request),
    priceNoteTh: row.price_note_th,
    priceNoteEn: row.price_note_en,
    materialsTh: row.materials_th,
    materialsEn: row.materials_en,
    certifications: row.certifications ?? [],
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

async function upsert({ productId, listing }, { tx } = {}) {
  requireTransaction(tx);
  await tx.execute(
    `
    INSERT INTO product_glocal_listings (
      product_id, is_published, is_pinned, title_en, description_en, glocal_category, unit,
      price_on_request, price_note_th, price_note_en, materials_th, materials_en, certifications
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) AS next
    ON DUPLICATE KEY UPDATE
      is_published = next.is_published, is_pinned = next.is_pinned,
      title_en = next.title_en, description_en = next.description_en,
      glocal_category = next.glocal_category, unit = next.unit,
      price_on_request = next.price_on_request, price_note_th = next.price_note_th,
      price_note_en = next.price_note_en, materials_th = next.materials_th,
      materials_en = next.materials_en, certifications = next.certifications
  `,
    [
      productId,
      listing.isPublished ? 1 : 0,
      listing.isPinned ? 1 : 0,
      listing.titleEn ?? null,
      listing.descriptionEn ?? null,
      listing.glocalCategory,
      listing.unit ?? null,
      listing.isPriceOnRequest ? 1 : 0,
      listing.priceNoteTh ?? null,
      listing.priceNoteEn ?? null,
      listing.materialsTh ?? null,
      listing.materialsEn ?? null,
      JSON.stringify(listing.certifications ?? [])
    ]
  );
}

async function unpublishByProductId(productId, { tx } = {}) {
  requireTransaction(tx);
  await tx.execute('UPDATE product_glocal_listings SET is_published = 0 WHERE product_id = ?', [
    productId
  ]);
}

module.exports = { mapListing, findByProductId, upsert, unpublishByProductId };
