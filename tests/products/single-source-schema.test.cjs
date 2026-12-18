const assert = require('node:assert/strict');
const { mkdtemp, readFile } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const { startDatabase, applyCanonicalSchema } = require('../support/isolatedMysql.cjs');
// The real model: its writes go through the transaction handed to it, never its own pool.
const ProductGlocalListing = require('../../netzero-server/src/models/ProductGlocalListing');

const root = path.join(__dirname, '../..');
const server = path.join(root, 'netzero-server');
const mysqld = process.env.NETZERO_TEST_MYSQLD;
const TABLES = ['products', 'product_glocal_listings'];
const CODES = ['fruit-vegetable', 'herb', 'food-beverage', 'textile', 'utensil', 'household', 'other'];

const sqlFile = (relative) => readFile(path.join(server, relative), 'utf8');
const partA = () => sqlFile('sql/upgrades/2026-12-18-product-single-source-a.sql');
const partB = () => sqlFile('sql/upgrades/2026-12-18-product-single-source-b.sql');

// Spec section 3: [name, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT], in canonical order.
const PRODUCT_COLUMNS = [
  ['id', 'int', 'NO', null],
  ['project_id', 'int', 'YES', null],
  ['title', 'varchar(255)', 'NO', null],
  ['description', 'text', 'YES', null],
  ['price', 'decimal(10,2)', 'NO', null],
  ['category', 'varchar(100)', 'NO', null],
  ['type', "enum('market','willing','barter')", 'NO', null],
  ['address', 'text', 'YES', null],
  ['coordinate', 'varchar(255)', 'YES', null],
  ['stock_quantity', 'int', 'YES', '0'],
  ['isRecommend', 'tinyint(1)', 'YES', '0'],
  ['user_id', 'int', 'NO', null],
  ['created_at', 'timestamp', 'YES', 'CURRENT_TIMESTAMP'],
  ['updated_at', 'timestamp', 'YES', 'CURRENT_TIMESTAMP'],
  ['unassigned_stock_quantity', 'int', 'YES', '0'],
  ['next_gallery_image_number', 'int unsigned', 'NO', '1'],
  ['community_id', 'int', 'YES', null],
  ['price_on_request', 'tinyint(1)', 'NO', '0'],
  ['price_note_th', 'varchar(255)', 'YES', null],
  ['unit_th', 'varchar(100)', 'YES', null],
  ['materials_th', 'text', 'YES', null],
  ['certifications', 'json', 'YES', null]
];
const LISTING_COLUMNS = [
  ['product_id', 'int', 'NO', null],
  ['is_published', 'tinyint(1)', 'NO', '0'],
  ['is_pinned', 'tinyint(1)', 'NO', '0'],
  ['title_en', 'varchar(255)', 'YES', null],
  ['description_en', 'text', 'YES', null],
  ['price_note_en', 'varchar(255)', 'YES', null],
  ['unit_en', 'varchar(100)', 'YES', null],
  ['materials_en', 'text', 'YES', null],
  ['created_at', 'timestamp', 'YES', 'CURRENT_TIMESTAMP'],
  ['updated_at', 'timestamp', 'YES', 'CURRENT_TIMESTAMP']
];

async function columnList(pool, schema, table) {
  const [rows] = await pool.query(
    `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`,
    [schema, table]
  );
  return rows.map((row) => [row.COLUMN_NAME, row.COLUMN_TYPE, row.IS_NULLABLE, row.COLUMN_DEFAULT]);
}

// Everything about the tables that a SQL file can change, ignoring column order.
async function describeTables(pool, schema) {
  const args = [schema, ...TABLES];
  const query = async (sql) => (await pool.query(sql, args))[0].map((row) => ({ ...row }));
  return {
    tables: await query(
      `SELECT TABLE_NAME, ENGINE, TABLE_COLLATION FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (?, ?) ORDER BY TABLE_NAME`
    ),
    columns: await query(
      `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA,
              CHARACTER_SET_NAME, COLLATION_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (?, ?) ORDER BY TABLE_NAME, COLUMN_NAME`
    ),
    indexes: await query(
      `SELECT TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX, COLUMN_NAME, NON_UNIQUE
       FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (?, ?)
       ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`
    ),
    foreignKeys: await query(
      `SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION, k.COLUMN_NAME,
              k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.UPDATE_RULE, r.DELETE_RULE
       FROM information_schema.KEY_COLUMN_USAGE k
       JOIN information_schema.REFERENTIAL_CONSTRAINTS r
         ON r.CONSTRAINT_SCHEMA = k.TABLE_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
            AND r.TABLE_NAME = k.TABLE_NAME
       WHERE k.TABLE_SCHEMA = ? AND k.TABLE_NAME IN (?, ?) AND k.REFERENCED_TABLE_NAME IS NOT NULL
       ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION`
    )
  };
}

test(
  'product single source: canonical shape and the two-part upgrade',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 120000
  },
  async (t) => {
    const scratch = await mkdtemp('/tmp/netzero-product-single-source-');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);

    // A database holding the pre-upgrade tables and the synthetic fixture rows.
    const fixture = await readFile(path.join(__dirname, 'fixtures/pre-single-source.sql'), 'utf8');
    const parents = (await Promise.all(['00-communities.sql', '01-users.sql'].map((name) => sqlFile('sql/seed/create/' + name)))).join('\n');
    const preUpgrade = async (name) => {
      const connection = await pool.getConnection();
      t.after(() => connection.release());
      await connection.query(`CREATE DATABASE ${name}`);
      await connection.query(`USE ${name}`);
      await connection.query(parents);
      await connection.query(fixture);
      return connection;
    };
    const hasPriceOnRequest = async (connection) =>
      (await connection.query("SHOW COLUMNS FROM products LIKE 'price_on_request'"))[0].length;

    await t.test('canonical files create the final shape', async () => {
      assert.deepEqual(await columnList(pool, 'netzero_fixture', 'products'), PRODUCT_COLUMNS);
      assert.deepEqual(
        await columnList(pool, 'netzero_fixture', 'product_glocal_listings'),
        LISTING_COLUMNS
      );
    });

    await t.test('copies every listing value', async () => {
      const db = await preUpgrade('copied');
      const [[before]] = await db.query('SELECT * FROM product_glocal_listings WHERE product_id = 4');
      const [[productBefore]] = await db.query('SELECT updated_at FROM products WHERE id = 4');
      await db.query(await partA());
      const [[product]] = await db.query(
        'SELECT price_on_request, price_note_th, unit_th, materials_th, certifications, updated_at FROM products WHERE id = 4'
      );
      assert.equal(product.price_on_request, 1);
      assert.equal(product.price_note_th, before.price_note_th);
      assert.equal(product.price_note_th, "ติดต่อสอบถามราคา 'ส่งออก'");
      assert.equal(product.materials_th, before.materials_th);
      assert.equal(product.materials_th, 'ผ้าฝ้าย ย้อมคราม\nสองชั้น');
      assert.deepEqual(product.certifications, before.certifications);
      assert.deepEqual(product.certifications, ['Fixture Standard', 'มาตรฐานทดสอบ']);
      assert.equal(product.unit_th, null);
      assert.deepEqual(product.updated_at, productBefore.updated_at, 'the copy keeps updated_at');
      const [[after]] = await db.query('SELECT * FROM product_glocal_listings WHERE product_id = 4');
      assert.equal(after.unit_en, before.unit);
      assert.equal(after.unit_en, 'piece (~200 g) ');
      for (const column of ['title_en', 'description_en', 'price_note_en', 'materials_en', 'updated_at']) {
        assert.deepEqual(after[column], before[column], column);
      }
      // Part A leaves the old listing columns for the old code.
      assert.equal(after.glocal_category, 'textile');
      assert.equal(after.unit, before.unit);
    });

    await t.test('maps categories', async () => {
      const db = await preUpgrade('mapped');
      // Beyond the fixture: Glocal fruit and vegetable, and the other two NetZero categories.
      await db.query(
        'INSERT INTO products (id, title, price, category, type, user_id) VALUES ' +
          "(5, 'ก', 1, 'อื่นๆ', 'market', 1), (6, 'ข', 1, 'ผักผลไม้', 'market', 1), " +
          "(7, 'ค', 1, 'เครื่องใช้', 'market', 1), (8, 'ง', 1, 'ของใช้ในครัวเรือน', 'market', 1), " +
          "(9, 'จ', 1, 'ผักผลไม้', 'market', 1)"
      );
      await db.query(
        'INSERT INTO product_glocal_listings (product_id, glocal_category) VALUES ' +
          "(6, 'fruit'), (7, 'food-beverage'), (9, 'vegetable')"
      );
      await db.query(await partA());
      const [rows] = await db.query('SELECT id, category FROM products ORDER BY id');
      assert.deepEqual(
        rows.map((row) => [row.id, row.category]),
        [
          [1, 'herb'],
          [2, 'utensil'],
          [3, 'food-beverage'],
          [4, 'textile'],
          [5, 'other'],
          [6, 'fruit-vegetable'],
          [7, 'food-beverage'],
          [8, 'household'],
          [9, 'fruit-vegetable']
        ]
      );
      const [[unlisted]] = await db.query(
        'SELECT price_on_request, price_note_th, unit_th, materials_th, certifications FROM products WHERE id = 2'
      );
      assert.deepEqual({ ...unlisted }, {
        price_on_request: 0,
        price_note_th: null,
        unit_th: null,
        materials_th: null,
        certifications: null
      });
    });

    await t.test('stops on an unknown category', async () => {
      const db = await preUpgrade('unknown_category');
      await db.query(
        "INSERT INTO products (id, title, price, category, type, user_id) VALUES (5, 'ก', 1, 'ของเล่น', 'market', 1)"
      );
      await assert.rejects(db.query(await partA()), { code: 'ER_SUBQUERY_NO_1_ROW' });
      assert.equal(await hasPriceOnRequest(db), 0);
      assert.equal((await db.query("SHOW COLUMNS FROM product_glocal_listings LIKE 'unit_en'"))[0].length, 0);
    });

    await t.test('stops on a listing outside the five Glocal categories', async () => {
      const db = await preUpgrade('event_listing');
      await db.query(
        "INSERT INTO products (id, title, price, category, type, user_id) VALUES (5, 'ก', 1, 'อื่นๆ', 'market', 1)"
      );
      await db.query("INSERT INTO product_glocal_listings (product_id, glocal_category) VALUES (5, 'event')");
      await assert.rejects(db.query(await partA()), { code: 'ER_SUBQUERY_NO_1_ROW' });
      assert.equal(await hasPriceOnRequest(db), 0);
    });

    await t.test('stops on a price-on-request listing whose product has a price', async () => {
      const db = await preUpgrade('priced_on_request');
      await db.query('UPDATE products SET price = 10 WHERE id = 4');
      await assert.rejects(db.query(await partA()), { code: 'ER_SUBQUERY_NO_1_ROW' });
      assert.equal(await hasPriceOnRequest(db), 0);
      assert.equal((await db.query("SHOW COLUMNS FROM product_glocal_listings LIKE 'unit_en'"))[0].length, 0);
      const [[column]] = await db.query("SHOW COLUMNS FROM product_glocal_listings LIKE 'glocal_category'");
      assert.equal(column.Null, 'NO', 'no DDL ran');
    });

    await t.test('the new listing save works between Part A and Part B', async () => {
      const db = await preUpgrade('between_parts');
      await db.query(await partA());
      const [[mode]] = await db.query('SELECT @@SESSION.sql_mode AS sqlMode');
      assert.match(mode.sqlMode, /STRICT_TRANS_TABLES/, 'the save is checked under strict mode');
      const [[listingBefore]] = await db.query('SELECT created_at FROM product_glocal_listings WHERE product_id = 4');
      await db.beginTransaction();
      try {
        // A new listing (product 2 had none) and an existing one (product 4).
        await ProductGlocalListing.upsert(
          {
            productId: 2,
            listing: {
              isPublished: true,
              isPinned: false,
              titleEn: 'Test Basket',
              descriptionEn: 'A woven basket',
              priceNoteEn: null,
              unitEn: 'basket',
              materialsEn: 'Rattan'
            }
          },
          { tx: db }
        );
        await ProductGlocalListing.upsert(
          {
            productId: 4,
            listing: {
              isPublished: false,
              isPinned: true,
              titleEn: 'Test Tote Bag v2',
              descriptionEn: null,
              priceNoteEn: 'Ask for export pricing',
              unitEn: 'bag',
              materialsEn: 'Cotton'
            }
          },
          { tx: db }
        );
        await db.commit();
      } catch (error) {
        await db.rollback();
        throw error;
      }
      const [rows] = await db.query(
        `SELECT product_id, is_published, is_pinned, title_en, description_en, price_note_en, unit_en,
           materials_en, glocal_category, created_at
         FROM product_glocal_listings WHERE product_id IN (2, 4) ORDER BY product_id`
      );
      const pick = ({ created_at: _createdAt, ...row }) => ({ ...row });
      assert.deepEqual(rows.map(pick), [
        {
          product_id: 2,
          is_published: 1,
          is_pinned: 0,
          title_en: 'Test Basket',
          description_en: 'A woven basket',
          price_note_en: null,
          unit_en: 'basket',
          materials_en: 'Rattan',
          glocal_category: null
        },
        {
          product_id: 4,
          is_published: 0,
          is_pinned: 1,
          title_en: 'Test Tote Bag v2',
          description_en: null,
          price_note_en: 'Ask for export pricing',
          unit_en: 'bag',
          materials_en: 'Cotton',
          glocal_category: 'textile'
        }
      ]);
      assert.deepEqual(rows[1].created_at, listingBefore.created_at, 'the existing row was updated');
      const read = await ProductGlocalListing.findByProductId(2, { tx: db });
      assert.equal(read.unitEn, 'basket');
    });

    await t.test('Part B stops before Part A', async () => {
      const db = await preUpgrade('b_first');
      await assert.rejects(db.query(await partB()), { code: 'ER_SUBQUERY_NO_1_ROW' });
      assert.equal((await db.query("SHOW COLUMNS FROM product_glocal_listings LIKE 'glocal_category'"))[0].length, 1);
    });

    await t.test('Part B leaves the final shape', async () => {
      const db = await preUpgrade('upgraded');
      await db.query(await partA());
      await db.query(await partB());
      const sorted = (columns) => [...columns].sort((a, b) => a[0].localeCompare(b[0]));
      assert.deepEqual(sorted(await columnList(pool, 'upgraded', 'products')), sorted(PRODUCT_COLUMNS));
      assert.deepEqual(
        await columnList(pool, 'upgraded', 'product_glocal_listings'),
        LISTING_COLUMNS
      );
      const [rows] = await db.query('SELECT category FROM products');
      for (const row of rows) assert.ok(CODES.includes(row.category), row.category);
    });

    await t.test('upgraded equals canonical', async () => {
      const upgraded = await describeTables(pool, 'upgraded');
      const names = upgraded.columns.map((column) => column.TABLE_NAME + '.' + column.COLUMN_NAME);
      assert.ok(names.includes('products.price_on_request'), 'the upgraded database ran Part A');
      assert.ok(!names.includes('product_glocal_listings.unit'), 'the upgraded database ran Part B');
      assert.deepEqual(upgraded, await describeTables(pool, 'netzero_fixture'));
    });
  }
);
