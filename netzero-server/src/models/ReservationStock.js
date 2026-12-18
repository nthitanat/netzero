const { pool } = require('../config/database');

function parseCertifications(value) {
  if (value === null || value === undefined) return [];
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function mapProduct(row) {
  return {
    productId: row.id,
    projectId: row.project_id,
    title: row.title,
    description: row.description,
    price: row.price,
    category: row.category,
    type: row.type,
    address: row.address,
    coordinate: row.coordinate,
    stockQuantity: row.stock_quantity,
    unassignedStockQuantity: row.unassigned_stock_quantity,
    isRecommended: Boolean(row.isRecommend),
    ownerId: row.user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    owner: {
      firstName: row.firstName,
      lastName: row.lastName,
      email: row.owner_email
    },
    priceOnRequest: Boolean(row.price_on_request),
    priceNoteTh: row.price_note_th ?? null,
    unitTh: row.unit_th ?? null,
    materialsTh: row.materials_th ?? null,
    certifications: parseCertifications(row.certifications),
    communityId: row.community_id ?? null,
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

async function findProductById(productId, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `
    SELECT p.id, p.project_id, p.title, p.description, p.price, p.category,
      p.type, p.address, p.coordinate, p.stock_quantity,
      p.unassigned_stock_quantity, p.isRecommend, p.user_id,
      p.created_at, p.updated_at, u.firstName, u.lastName,
      u.email AS owner_email, p.community_id, c.slug AS community_slug,
      c.name_th AS community_name_th, c.name_en AS community_name_en,
      p.price_on_request, p.price_note_th, p.unit_th, p.materials_th, p.certifications
    FROM products p LEFT JOIN users u ON p.user_id = u.id
      LEFT JOIN communities c ON c.id = p.community_id
    WHERE p.id = ?
  `,
    [productId]
  );
  return rows[0] ? mapProduct(rows[0]) : null;
}

async function findEventStock({ eventId, productId }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ep.stock_quantity FROM event_products ep JOIN events e ON e.id = ep.event_id
     WHERE ep.event_id = ? AND ep.product_id = ? AND ep.status = 'confirmed' AND e.status = 'active'
     ${tx ? 'FOR UPDATE' : ''}`,
    [eventId, productId]
  );
  return rows[0] ? { stockQuantity: rows[0].stock_quantity } : null;
}

async function decrementProductStock({ productId, quantity, isEvent }, { tx }) {
  const query = isEvent
    ? `UPDATE products SET stock_quantity = stock_quantity - ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND stock_quantity >= ?`
    : `UPDATE products SET stock_quantity = stock_quantity - ?,
         unassigned_stock_quantity = unassigned_stock_quantity - ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND stock_quantity >= ? AND unassigned_stock_quantity >= ?`;
  const values = isEvent
    ? [quantity, productId, quantity]
    : [quantity, quantity, productId, quantity, quantity];
  const [result] = await tx.execute(query, values);
  return result.affectedRows > 0;
}

async function decrementEventStock({ eventId, productId, quantity }, { tx }) {
  const [result] = await tx.execute(
    `
    UPDATE event_products ep JOIN events e ON e.id = ep.event_id
    SET ep.stock_quantity = ep.stock_quantity - ?, ep.updated_at = CURRENT_TIMESTAMP
    WHERE ep.event_id = ? AND ep.product_id = ? AND ep.stock_quantity >= ?
      AND ep.status = 'confirmed' AND e.status = 'active'
  `,
    [quantity, eventId, productId, quantity]
  );
  return result.affectedRows > 0;
}

module.exports = {
  findProductById,
  findEventStock,
  decrementProductStock,
  decrementEventStock
};
