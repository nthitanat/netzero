const { pool } = require('../config/database');
const { PUBLIC_COURSE_SQL, PUBLIC_COURSE_JOINS } = require('./Course');

function mapCategory(row) {
  return {
    categoryId: row.id,
    slug: row.slug,
    nameTh: row.name_th,
    nameEn: row.name_en,
    descriptionTh: row.description_th,
    descriptionEn: row.description_en,
    icon: row.icon,
    sortOrder: row.sort_order,
    isPublished: Boolean(row.is_published)
  };
}

// Published categories that hold at least one public course; the count uses the same K14 rule as
// the course list (the inner join drops categories without one).
async function listPublicWithCounts({ limit, offset }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT cat.id, cat.slug, cat.name_th, cat.name_en, cat.description_th, cat.description_en,
       cat.icon, cat.sort_order, cat.is_published, COUNT(c.id) AS course_count
     FROM courses c ${PUBLIC_COURSE_JOINS}
     WHERE ${PUBLIC_COURSE_SQL}
     GROUP BY cat.id
     ORDER BY cat.sort_order, cat.id LIMIT ? OFFSET ?`,
    [String(limit), String(offset)]
  );
  return rows.map((row) => ({
    categoryId: row.id,
    slug: row.slug,
    nameTh: row.name_th,
    nameEn: row.name_en,
    descriptionTh: row.description_th,
    descriptionEn: row.description_en,
    icon: row.icon,
    sortOrder: row.sort_order,
    courseCount: Number(row.course_count)
  }));
}

async function insert(data, { tx } = {}) {
  const database = tx || pool;
  const [result] = await database.execute(
    'INSERT INTO course_categories (slug, name_th, name_en, description_th, description_en, icon, ' +
      'sort_order, is_published) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [
      data.slug,
      data.nameTh ?? null,
      data.nameEn ?? null,
      data.descriptionTh ?? null,
      data.descriptionEn ?? null,
      data.icon ?? null,
      data.sortOrder ?? 0,
      data.isPublished ? 1 : 0
    ]
  );
  return result.insertId;
}

// The categories that exist for these slugs; a missing slug has no entry.
async function findBySlugs(slugs, { tx } = {}) {
  if (slugs.length === 0) return [];
  const database = tx || pool;
  const placeholders = slugs.map(() => '?').join(', ');
  const [rows] = await database.execute(
    `SELECT id, slug, name_th, name_en, description_th, description_en, icon, sort_order, is_published
     FROM course_categories WHERE slug IN (${placeholders}) ORDER BY sort_order, id`,
    slugs
  );
  return rows.map(mapCategory);
}

module.exports = { listPublicWithCounts, insert, findBySlugs };
