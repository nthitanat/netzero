const assert = require('node:assert/strict');
const { mkdtemp, readFile } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const { startDatabase, applyCanonicalSchema } = require('../support/isolatedMysql.cjs');

const root = path.join(__dirname, '../..');
const server = path.join(root, 'netzero-server');
const mysqld = process.env.NETZERO_TEST_MYSQLD;
const RETIREMENT_TABLES = ['image_retirements'];
const COMMUNITY_TABLES = [
  'community_profiles',
  'community_images',
  'community_members',
  'community_timeline_items',
  'community_videos',
  'community_links'
];

// The 2026-12-16 community_members table, as released to production (no rows there).
const COMMUNITY_MEMBERS_2026_12_16 = `
CREATE TABLE community_members (
  community_id int NOT NULL,
  user_id int NOT NULL,
  role enum('head','member') NOT NULL DEFAULT 'member',
  show_on_glocal tinyint(1) NOT NULL DEFAULT '0',
  glocal_consent_by int DEFAULT NULL,
  glocal_consent_at timestamp NULL DEFAULT NULL,
  display_name_th varchar(255) DEFAULT NULL,
  display_name_en varchar(255) DEFAULT NULL,
  title_th varchar(255) DEFAULT NULL,
  title_en varchar(255) DEFAULT NULL,
  expertise json DEFAULT NULL,
  photo_url varchar(500) DEFAULT NULL,
  display_order int NOT NULL DEFAULT '0',
  added_by int DEFAULT NULL,
  joined_at timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (community_id, user_id),
  KEY idx_community_members_user (user_id),
  KEY idx_community_members_role (community_id, role),
  CONSTRAINT fk_community_members_community FOREIGN KEY (community_id)
    REFERENCES communities (id) ON DELETE RESTRICT,
  CONSTRAINT fk_community_members_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_community_members_consent_by FOREIGN KEY (glocal_consent_by)
    REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_community_members_added_by FOREIGN KEY (added_by)
    REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;`;

// Production's events and products before the drift upgrade (2026-12-16 merge record, finding 1).
const DRIFTED_EVENTS = `
CREATE TABLE events (
  id int NOT NULL AUTO_INCREMENT,
  title varchar(255) NOT NULL,
  description text,
  event_date date NOT NULL,
  location varchar(255) DEFAULT NULL,
  category varchar(100) DEFAULT NULL,
  organizer varchar(255) DEFAULT NULL,
  organizer_user_id int DEFAULT NULL,
  contact_email varchar(255) DEFAULT NULL,
  contact_phone varchar(20) DEFAULT NULL,
  max_participants int DEFAULT '0',
  current_participants int DEFAULT '0',
  registration_deadline date DEFAULT NULL,
  status enum('active','inactive','cancelled') DEFAULT 'active',
  isRecommended tinyint(1) DEFAULT '0',
  created_at timestamp NULL,
  updated_at timestamp NULL,
  community_id int DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_events_event_date (event_date),
  KEY idx_events_category (category),
  KEY idx_events_status (status),
  KEY idx_events_isRecommended (isRecommended),
  KEY idx_events_created_at (created_at),
  KEY idx_events_organizer_user_id (organizer_user_id),
  KEY idx_events_community_id (community_id),
  CONSTRAINT fk_events_organizer FOREIGN KEY (organizer_user_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_events_community FOREIGN KEY (community_id) REFERENCES communities (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3;`;
const DRIFTED_PRODUCTS = `
CREATE TABLE products (
  id int NOT NULL AUTO_INCREMENT,
  project_id int DEFAULT NULL,
  title varchar(255) NOT NULL,
  description text,
  price decimal(10,2) NOT NULL,
  category varchar(100) NOT NULL,
  type enum('market','willing','barter') NOT NULL,
  address text,
  coordinate varchar(255) DEFAULT NULL COMMENT 'Stored as comma-separated lat,lng values',
  stock_quantity int DEFAULT '0',
  isRecommend tinyint(1) DEFAULT '0',
  user_id int NOT NULL,
  created_at timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  unassigned_stock_quantity int DEFAULT '0' COMMENT 'Stock available for assignment to events',
  next_gallery_image_number int unsigned NOT NULL DEFAULT '1',
  community_id int DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_products_user_id (user_id),
  KEY idx_products_category (category),
  KEY idx_products_type (type),
  KEY idx_products_isRecommend (isRecommend),
  KEY idx_products_created_at (created_at),
  KEY idx_products_community_id (community_id),
  CONSTRAINT products_ibfk_1 FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_products_community FOREIGN KEY (community_id) REFERENCES communities (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3;`;

const sqlFile = (relative) => readFile(path.join(server, relative), 'utf8');

// A connection on its own database, so one fixture server can hold several schemas to compare.
async function openSchema(pool, name) {
  const connection = await pool.getConnection();
  await connection.query('CREATE DATABASE ' + name);
  await connection.query('USE ' + name);
  return connection;
}

async function applyCreateFiles(connection, names) {
  for (const name of names) await connection.query(await sqlFile('sql/seed/create/' + name + '.sql'));
}

// Everything about the named tables that a SQL file can change, for an exact comparison.
async function describeTables(pool, schema, tables) {
  const marks = tables.map(() => '?').join(', ');
  const args = [schema, ...tables];
  const query = async (sql) => (await pool.query(sql, args))[0].map((row) => ({ ...row }));
  return {
    tables: await query(
      `SELECT TABLE_NAME, ENGINE, TABLE_COLLATION FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (${marks}) ORDER BY TABLE_NAME`
    ),
    columns: await query(
      `SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT,
              EXTRA, GENERATION_EXPRESSION, CHARACTER_SET_NAME, COLLATION_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (${marks}) ORDER BY TABLE_NAME, ORDINAL_POSITION`
    ),
    indexes: await query(
      `SELECT TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX, COLUMN_NAME, NON_UNIQUE
       FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN (${marks})
       ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`
    ),
    foreignKeys: await query(
      `SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION, k.COLUMN_NAME,
              k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.UPDATE_RULE, r.DELETE_RULE
       FROM information_schema.KEY_COLUMN_USAGE k
       JOIN information_schema.REFERENTIAL_CONSTRAINTS r
         ON r.CONSTRAINT_SCHEMA = k.TABLE_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
            AND r.TABLE_NAME = k.TABLE_NAME
       WHERE k.TABLE_SCHEMA = ? AND k.TABLE_NAME IN (${marks}) AND k.REFERENCED_TABLE_NAME IS NOT NULL
       ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION`
    ),
    checks: await query(
      `SELECT t.TABLE_NAME, c.CONSTRAINT_NAME, c.CHECK_CLAUSE
       FROM information_schema.CHECK_CONSTRAINTS c
       JOIN information_schema.TABLE_CONSTRAINTS t
         ON t.CONSTRAINT_SCHEMA = c.CONSTRAINT_SCHEMA AND t.CONSTRAINT_NAME = c.CONSTRAINT_NAME
       WHERE t.TABLE_SCHEMA = ? AND t.TABLE_NAME IN (${marks}) AND t.CONSTRAINT_TYPE = 'CHECK'
       ORDER BY t.TABLE_NAME, c.CONSTRAINT_NAME`
    )
  };
}

// Compares one database's tables with the canonical ones in the fixture database.
async function assertMatchesCanonical(pool, schema, tables) {
  const actual = await describeTables(pool, schema, tables);
  assert.ok(actual.columns.length >= tables.length * 3, 'the comparison reads real tables');
  assert.deepEqual(actual, await describeTables(pool, 'netzero_fixture', tables));
}

test(
  'community profile tables: canonical schema, upgrade and events drift',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 120000
  },
  async (t) => {
    const scratch = await mkdtemp('/tmp/netzero-profiles-schema-');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    await pool.query(
      'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
        "(1, 'a@example.test', 'x', 'A', 'A', 'user', 1), (2, 'b@example.test', 'x', 'B', 'B', 'user', 1)"
    );
    await pool.query(
      'INSERT INTO communities (id, slug, name_th, name_en) VALUES ' +
        "(1, 'first-community', 'หนึ่ง', 'One'), (2, 'second-community', 'สอง', 'Two')"
    );
    const image = async (communityId, role, position = null) => {
      const [result] = await pool.execute(
        'INSERT INTO community_images (community_id, role, display_position, relative_path, ' +
          'mime_type, size_bytes) VALUES (?, ?, ?, ?, ?, ?)',
        [communityId, role, position, `communities/${communityId}/${role}/${role}_x.png`, 'image/png', 10]
      );
      return result.insertId;
    };

    await t.test('canonical files create every community table', async () => {
      const [rows] = await pool.query('SHOW TABLES');
      const names = rows.map((row) => Object.values(row)[0]);
      for (const table of COMMUNITY_TABLES) assert.ok(names.includes(table), table);
    });

    await t.test('image_retirements replaces product_image_retirements', async () => {
      const [rows] = await pool.query('SHOW TABLES');
      const names = rows.map((row) => Object.values(row)[0]);
      assert.ok(names.includes('image_retirements'));
      assert.ok(!names.includes('product_image_retirements'));
      const [columns] = await pool.query(
        "SELECT COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'image_retirements' ORDER BY ORDINAL_POSITION"
      );
      assert.deepEqual(
        columns.map((row) => [row.COLUMN_NAME, row.COLUMN_TYPE]),
        [
          ['id', 'bigint unsigned'],
          ['resource', "enum('product','community')"],
          ['resource_id', 'int'],
          ['relative_path', 'varchar(1024)'],
          ['delete_after', 'datetime'],
          ['needs_review', 'tinyint(1)']
        ]
      );
      await assert.rejects(
        pool.execute(
          "INSERT INTO image_retirements (resource, resource_id, relative_path, delete_after) VALUES ('event', 1, 'x', NOW())"
        )
      );
    });

    await t.test('retirement reference checks use the resource image table', async () => {
      const ImageRetirement = require(path.join(server, 'src/models/ImageRetirement'));
      const tx = pool;
      await pool.execute(
        "INSERT INTO products (id, title, price, category, type, user_id) VALUES (501, 'p', 1, 'c', 'market', 1)"
      );
      await pool.execute(
        "INSERT INTO product_images (product_id, role, relative_path, mime_type, size_bytes) VALUES (501, 'thumbnail', 'products/thumbnail/501/t.jpg', 'image/jpeg', 1)"
      );
      const communityPath = 'communities/1/person/person_ref.png';
      await pool.execute(
        'INSERT INTO community_images (community_id, role, relative_path, mime_type, size_bytes) VALUES (1, ?, ?, ?, 1)',
        ['person', communityPath, 'image/png']
      );
      const check = (resource, relativePath) =>
        ImageRetirement.isReferenced({ resource, relativePath }, { tx });
      assert.equal(await check('product', 'products/thumbnail/501/t.jpg'), true);
      assert.equal(await check('community', communityPath), true);
      // Each resource looks only in its own table.
      assert.equal(await check('community', 'products/thumbnail/501/t.jpg'), false);
      assert.equal(await check('product', communityPath), false);
      assert.equal(await check('product', 'products/thumbnail/501/other.jpg'), false);
      await assert.rejects(check('event', 'x'), /resource/i);
    });

    await t.test('retirement rows enqueue, list, postpone, review and delete', async () => {
      const ImageRetirement = require(path.join(server, 'src/models/ImageRetirement'));
      const context = { tx: pool };
      const past = new Date(Date.now() - 1000);
      await ImageRetirement.enqueue(
        { resource: 'community', resourceId: 1, relativePath: 'communities/1/x.png', deleteAfter: past },
        context
      );
      await ImageRetirement.enqueue(
        { resource: 'product', resourceId: 501, relativePath: 'products/x.png', deleteAfter: past },
        context
      );
      const due = await ImageRetirement.listDue({ limit: 10 }, context);
      assert.deepEqual(
        due.map(({ resource, resourceId, relativePath }) => [resource, resourceId, relativePath]),
        [
          ['community', 1, 'communities/1/x.png'],
          ['product', 501, 'products/x.png']
        ]
      );
      await ImageRetirement.postpone(due[0].retirementId, context);
      await ImageRetirement.markForReview(due[1].retirementId, context);
      assert.deepEqual(await ImageRetirement.listDue({ limit: 10 }, context), []);
      await ImageRetirement.deleteById(due[0].retirementId, context);
      await ImageRetirement.deleteById(due[1].retirementId, context);
      const [[left]] = await pool.query('SELECT COUNT(*) AS count FROM image_retirements');
      assert.equal(left.count, 0);
    });

    await t.test('readiness requires image_retirements only when retirement is on', async () => {
      const { verifyPipelineReadiness } = require(path.join(server, 'src/config/pipelineReadiness'));
      await verifyPipelineReadiness({ tx: pool, imageRetirementEnabled: true });
      await pool.query('RENAME TABLE image_retirements TO hidden_image_retirements');
      try {
        await verifyPipelineReadiness({ tx: pool });
        await verifyPipelineReadiness({ tx: pool, imageRetirementEnabled: false });
        await assert.rejects(verifyPipelineReadiness({ tx: pool, imageRetirementEnabled: true }), {
          code: 'PIPELINE_SCHEMA_NOT_READY'
        });
        // The old option name no longer turns the check on.
        await verifyPipelineReadiness({ tx: pool, productImageRetirementEnabled: true });
      } finally {
        await pool.query('RENAME TABLE hidden_image_retirements TO image_retirements');
      }
    });

    await t.test('a head needs an account', async () => {
      await assert.rejects(
        pool.execute(
          "INSERT INTO community_members (community_id, user_id, role, display_name_th) VALUES (1, NULL, 'head', 'x')"
        ),
        { code: 'ER_CHECK_CONSTRAINT_VIOLATED' }
      );
    });

    await t.test('a profile-only member needs a name', async () => {
      await assert.rejects(
        pool.execute("INSERT INTO community_members (community_id, user_id, role) VALUES (1, NULL, 'member')"),
        { code: 'ER_CHECK_CONSTRAINT_VIOLATED' }
      );
      await pool.execute(
        "INSERT INTO community_members (community_id, user_id, role, display_name_en) VALUES (1, NULL, 'member', 'A')"
      );
      await pool.execute(
        "INSERT INTO community_members (community_id, user_id, role, display_name_th) VALUES (1, NULL, 'member', 'ข')"
      );
    });

    await t.test('an image from another community is refused', async () => {
      const foreign = await image(2, 'person');
      await assert.rejects(
        pool.execute(
          'INSERT INTO community_members (community_id, role, display_name_en, photo_image_id) ' +
            "VALUES (1, 'member', 'B', ?)",
          [foreign]
        ),
        { code: 'ER_NO_REFERENCED_ROW_2' }
      );
    });

    await t.test('an image in use cannot be deleted', async () => {
      const own = await image(1, 'person');
      await pool.execute(
        "INSERT INTO community_members (community_id, role, display_name_en, photo_image_id) VALUES (1, 'member', 'C', ?)",
        [own]
      );
      await assert.rejects(pool.execute('DELETE FROM community_images WHERE id = ?', [own]), {
        code: 'ER_ROW_IS_REFERENCED_2'
      });
      const [timeline] = await pool.execute(
        'INSERT INTO community_timeline_items (community_id, period_label, title_th, display_position, image_id) ' +
          "VALUES (1, '2024', 'หัวข้อ', 1, ?)",
        [await image(1, 'timeline')]
      );
      assert.ok(timeline.insertId > 0);
      await assert.rejects(
        pool.execute(
          'INSERT INTO community_videos (community_id, video_key, title_th, display_position, thumbnail_image_id) ' +
            "VALUES (1, 'abcdefghijk', 'วิดีโอ', 1, ?)",
          [await image(2, 'video_thumbnail')]
        ),
        { code: 'ER_NO_REFERENCED_ROW_2' }
      );
    });

    await t.test('one cover per community', async () => {
      await image(1, 'cover');
      await assert.rejects(image(1, 'cover'), { code: 'ER_DUP_ENTRY' });
      await image(2, 'cover');
      await assert.rejects(image(1, 'gallery'), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
      await assert.rejects(image(1, 'person', 3), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
      await image(1, 'gallery', 1);
      await image(1, 'gallery', 2);
    });

    await t.test('video keys and links are constrained', async () => {
      await assert.rejects(
        pool.execute(
          "INSERT INTO community_videos (community_id, video_key, title_th, display_position) VALUES (1, 'short', 'ก', 1)"
        ),
        { code: 'ER_CHECK_CONSTRAINT_VIOLATED' }
      );
      await pool.execute(
        "INSERT INTO community_videos (community_id, video_key, title_th, display_position) VALUES (1, 'A_b-1234567', 'ก', 1)"
      );
      await assert.rejects(
        pool.execute(
          "INSERT INTO community_videos (community_id, video_key, title_th, display_position) VALUES (1, 'A_b-1234567', 'ข', 2)"
        ),
        { code: 'ER_DUP_ENTRY' }
      );
      await pool.execute(
        "INSERT INTO community_profiles (community_id, tagline_en) VALUES (1, 'Hello')"
      );
      const [[profile]] = await pool.execute(
        'SELECT glocal_status, registration_open, is_featured, version FROM community_profiles WHERE community_id = 1'
      );
      assert.deepEqual(
        { ...profile },
        { glocal_status: 'draft', registration_open: 0, is_featured: 0, version: 1 }
      );
      await pool.execute(
        "INSERT INTO community_links (community_id, kind, value, display_position) VALUES (1, 'website', 'https://example.test', 1)"
      );
    });

    await t.test('readiness requires the community profile tables', async () => {
      const { verifyPipelineReadiness } = require(path.join(server, 'src/config/pipelineReadiness'));
      await verifyPipelineReadiness({ tx: pool });
      for (const table of ['community_profiles', 'community_images', 'community_timeline_items', 'community_videos', 'community_links']) {
        await pool.query(`RENAME TABLE ${table} TO hidden_${table}`);
        try {
          await assert.rejects(verifyPipelineReadiness({ tx: pool }), {
            code: 'PIPELINE_SCHEMA_NOT_READY'
          });
        } finally {
          await pool.query(`RENAME TABLE hidden_${table} TO ${table}`);
        }
      }
    });

    await t.test('upgrade matches canonical', async () => {
      const connection = await openSchema(pool, 'upgraded');
      t.after(() => connection.release());
      await applyCreateFiles(connection, ['00-communities', '01-users']);
      await connection.query(COMMUNITY_MEMBERS_2026_12_16);
      // The 2026-11-17 retirement table, as released, with rows queued for deletion.
      await connection.query(await sqlFile('sql/upgrades/2026-11-17-product-image-retirements.sql'));
      await connection.query(
        'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
          "(1, 'a@example.test', 'x', 'A', 'A', 'user', 1), (2, 'b@example.test', 'x', 'B', 'B', 'user', 1)," +
          "(3, 'c@example.test', 'x', 'C', 'C', 'user', 1);" +
          "INSERT INTO communities (id, slug, name_th, name_en) VALUES (1, 'first-community', 'ก', 'A'), (2, 'second-community', 'ข', 'B');" +
          'INSERT INTO community_members (community_id, user_id, role, show_on_glocal, display_name_th, ' +
          'display_name_en, photo_url, display_order) VALUES ' +
          "(1, 1, 'head', 1, 'หัวหน้า', 'Head', '/images/members/head.png', 2)," +
          "(1, 2, 'member', 1, 'สมาชิก', 'Member', 'https://assets.example.test/m.png', 1)," +
          "(2, 3, 'head', 0, 'ผู้นำ', NULL, NULL, 0);" +
          'INSERT INTO product_image_retirements (id, product_id, relative_path, delete_after, needs_review) VALUES ' +
          "(7, 2, 'products/thumbnail/2/thumbnail_2_a.png', '2026-12-01 10:00:00', 0)," +
          "(9, 3, 'products/images/3/image_4_b.png', '2026-12-02 11:30:00', 1)"
      );
      const upgrade = await sqlFile('sql/upgrades/2026-12-17-community-profiles.sql');
      const printed = (results, name) =>
        results.filter(Array.isArray).flat().filter((row) => row && name in row);
      const [firstRun] = await connection.query(upgrade);
      // Preflight: the photo_url values about to be dropped are counted while the column exists.
      assert.deepEqual(
        printed(firstRun, 'community_members_with_photo_url').map((row) => Number(row.community_members_with_photo_url)),
        [2]
      );
      assert.deepEqual(
        printed(firstRun, 'product_image_retirements_rows').map((row) => Number(row.product_image_retirements_rows)),
        [2]
      );

      const [members] = await connection.query(
        'SELECT id, community_id, user_id, role, show_on_glocal, display_name_th, display_name_en, ' +
          'display_order, is_leader, photo_image_id FROM community_members ORDER BY id'
      );
      assert.deepEqual(
        members.map((row) => ({ ...row })),
        [
          { id: 1, community_id: 1, user_id: 1, role: 'head', show_on_glocal: 1, display_name_th: 'หัวหน้า', display_name_en: 'Head', display_order: 2, is_leader: 0, photo_image_id: null },
          { id: 2, community_id: 1, user_id: 2, role: 'member', show_on_glocal: 1, display_name_th: 'สมาชิก', display_name_en: 'Member', display_order: 1, is_leader: 0, photo_image_id: null },
          { id: 3, community_id: 2, user_id: 3, role: 'head', show_on_glocal: 0, display_name_th: 'ผู้นำ', display_name_en: null, display_order: 0, is_leader: 0, photo_image_id: null }
        ]
      );
      const [[photoColumn]] = await connection.query(
        "SELECT COUNT(*) AS count FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'community_members' AND COLUMN_NAME = 'photo_url'"
      );
      assert.equal(photoColumn.count, 0);
      await assertMatchesCanonical(pool, 'upgraded', [...COMMUNITY_TABLES, ...RETIREMENT_TABLES]);

      // Retirement rows moved with their ids and flags; the old table is gone.
      const [retirements] = await connection.query(
        "SELECT id, resource, resource_id, relative_path, DATE_FORMAT(delete_after, '%Y-%m-%d %H:%i:%s') AS delete_after, needs_review FROM image_retirements ORDER BY id"
      );
      assert.deepEqual(
        retirements.map((row) => ({ ...row })),
        [
          { id: 7, resource: 'product', resource_id: 2, relative_path: 'products/thumbnail/2/thumbnail_2_a.png', delete_after: '2026-12-01 10:00:00', needs_review: 0 },
          { id: 9, resource: 'product', resource_id: 3, relative_path: 'products/images/3/image_4_b.png', delete_after: '2026-12-02 11:30:00', needs_review: 1 }
        ]
      );
      const [[oldTable]] = await connection.query(
        "SELECT COUNT(*) AS count FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_image_retirements'"
      );
      assert.equal(oldTable.count, 0);

      // A second apply changes nothing, prints no photo_url count (the column is gone) and
      // leaves a foreign key of an already rebuilt table alone.
      // (MySQL refuses a CASCADE key beside the checks, so they are lifted for the probe.)
      const checks = {
        chk_community_members_head_account: "`role` <> 'head' OR `user_id` IS NOT NULL",
        chk_community_members_identity:
          'user_id IS NOT NULL OR COALESCE(display_name_th, display_name_en) IS NOT NULL'
      };
      for (const name of Object.keys(checks)) {
        await connection.query(`ALTER TABLE community_members DROP CHECK ${name}`);
      }
      await connection.query('ALTER TABLE community_members DROP FOREIGN KEY fk_community_members_user');
      await connection.query(
        'ALTER TABLE community_members ADD CONSTRAINT fk_community_members_user ' +
          'FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE'
      );
      const [secondRun] = await connection.query(upgrade);
      assert.deepEqual(printed(secondRun, 'community_members_with_photo_url'), []);
      assert.deepEqual(printed(secondRun, 'product_image_retirements_rows'), []);
      const [[userKey]] = await connection.query(
        "SELECT DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'community_members' AND CONSTRAINT_NAME = 'fk_community_members_user'"
      );
      assert.equal(userKey.DELETE_RULE, 'CASCADE', 'a rebuilt table keeps its foreign key');
      await connection.query('ALTER TABLE community_members DROP FOREIGN KEY fk_community_members_user');
      await connection.query(
        'ALTER TABLE community_members ADD CONSTRAINT fk_community_members_user ' +
          'FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT'
      );
      for (const [name, clause] of Object.entries(checks)) {
        await connection.query(`ALTER TABLE community_members ADD CONSTRAINT ${name} CHECK (${clause})`);
      }
      await assertMatchesCanonical(pool, 'upgraded', [...COMMUNITY_TABLES, ...RETIREMENT_TABLES]);
      const [[count]] = await connection.query('SELECT COUNT(*) AS count FROM community_members');
      assert.equal(count.count, 3);
      const [[retired]] = await connection.query('SELECT COUNT(*) AS count FROM image_retirements');
      assert.equal(retired.count, 2);
    });

    await t.test('upgrade without a retirement table still creates image_retirements', async () => {
      const connection = await openSchema(pool, 'upgraded_fresh');
      t.after(() => connection.release());
      await applyCreateFiles(connection, ['00-communities', '01-users']);
      await connection.query(COMMUNITY_MEMBERS_2026_12_16);
      await connection.query(await sqlFile('sql/upgrades/2026-12-17-community-profiles.sql'));
      await assertMatchesCanonical(pool, 'upgraded_fresh', RETIREMENT_TABLES);
      const [[count]] = await connection.query('SELECT COUNT(*) AS count FROM image_retirements');
      assert.equal(count.count, 0);
    });

    await t.test('upgrade keeps the old retirement table when an id collides', async () => {
      const connection = await openSchema(pool, 'upgraded_collision');
      t.after(() => connection.release());
      await applyCreateFiles(connection, ['00-communities', '01-users']);
      await connection.query(COMMUNITY_MEMBERS_2026_12_16);
      await connection.query(await sqlFile('sql/upgrades/2026-11-17-product-image-retirements.sql'));
      // A run that stopped after creating the new table, then the new API recorded a retirement
      // under an id the old table also uses.
      await applyCreateFiles(connection, ['28-image_retirements']);
      await connection.query(
        "INSERT INTO product_image_retirements (id, product_id, relative_path, delete_after) VALUES " +
          "(4, 2, 'products/cover/2/cover_2_old.png', '2026-12-03 09:00:00')," +
          "(5, 2, 'products/cover/2/cover_2_old2.png', '2026-12-03 09:00:00');" +
          "INSERT INTO image_retirements (id, resource, resource_id, relative_path, delete_after) VALUES " +
          "(4, 'community', 1, 'communities/1/cover/cover_new.png', '2026-12-04 09:00:00')"
      );
      const upgrade = await sqlFile('sql/upgrades/2026-12-17-community-profiles.sql');
      await assert.rejects(connection.query(upgrade), {
        code: 'ER_NO_SUCH_TABLE',
        sqlMessage: /upgrade_stopped_old_retirement_rows_not_copied/
      });
      const [old] = await connection.query('SELECT id, product_id, relative_path FROM product_image_retirements ORDER BY id');
      assert.deepEqual(
        old.map((row) => ({ ...row })),
        [
          { id: 4, product_id: 2, relative_path: 'products/cover/2/cover_2_old.png' },
          { id: 5, product_id: 2, relative_path: 'products/cover/2/cover_2_old2.png' }
        ]
      );
      // The new table keeps its own row (id 4); the non-colliding old row (id 5) was copied.
      const [moved] = await connection.query('SELECT id, resource, resource_id FROM image_retirements ORDER BY id');
      assert.deepEqual(
        moved.map((row) => ({ ...row })),
        [
          { id: 4, resource: 'community', resource_id: 1 },
          { id: 5, resource: 'product', resource_id: 2 }
        ]
      );
    });

    await t.test('upgrade finishes a run that copied the rows but did not drop the old table', async () => {
      const connection = await openSchema(pool, 'upgraded_partial');
      t.after(() => connection.release());
      await applyCreateFiles(connection, ['00-communities', '01-users']);
      await connection.query(COMMUNITY_MEMBERS_2026_12_16);
      await connection.query(await sqlFile('sql/upgrades/2026-11-17-product-image-retirements.sql'));
      await connection.query(
        "INSERT INTO product_image_retirements (id, product_id, relative_path, delete_after) VALUES (4, 2, 'products/cover/2/cover_2_c.png', '2026-12-03 09:00:00')"
      );
      const upgrade = await sqlFile('sql/upgrades/2026-12-17-community-profiles.sql');
      await connection.query(upgrade);
      // Put the old table back, as if the drop had failed: the copy must not duplicate the row.
      await connection.query(await sqlFile('sql/upgrades/2026-11-17-product-image-retirements.sql'));
      await connection.query(
        "INSERT INTO product_image_retirements (id, product_id, relative_path, delete_after) VALUES (4, 2, 'products/cover/2/cover_2_c.png', '2026-12-03 09:00:00')"
      );
      await connection.query(upgrade);
      const [rows] = await connection.query('SELECT id, resource, resource_id FROM image_retirements');
      assert.deepEqual(rows.map((row) => ({ ...row })), [{ id: 4, resource: 'product', resource_id: 2 }]);
    });

    await t.test('events drift upgrade matches canonical and keeps rows', async () => {
      const connection = await openSchema(pool, 'drifted');
      t.after(() => connection.release());
      await applyCreateFiles(connection, ['00-communities', '01-users']);
      await connection.query(DRIFTED_EVENTS + DRIFTED_PRODUCTS);
      await connection.query(
        "INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES (1, 'a@example.test', 'x', 'A', 'A', 'user', 1);" +
          "INSERT INTO events (id, title, description, event_date, registration_deadline, location, category, organizer, status, created_at, updated_at) VALUES " +
          "(4, 'ธุรกิจแมตชิ่ง Business Matching', 'รายละเอียดภาษาไทย', '2026-12-10', '2026-12-01', 'จุฬาฯ', 'งานแสดงสินค้า', 'ศูนย์ชุมชนจุฬาฯ', 'inactive', '2026-12-16 10:00:00', '2026-12-16 11:00:00');" +
          "INSERT INTO products (id, title, description, price, category, type, address, user_id) VALUES (12, 'ผ้าม้ง', 'งานปัก', 100, 'textile', 'market', '99 หมู่ 3 ตำบลขุนสถาน อำเภอนาน้อย จังหวัดน่าน', 1)"
      );
      const snapshot = async () => {
        const [events] = await connection.query(
          'SELECT id, HEX(title) AS title, HEX(description) AS description, DATE(event_date) AS event_day, ' +
            'DATE(registration_deadline) AS deadline_day, HEX(location) AS location, HEX(category) AS category, HEX(organizer) AS organizer, status, ' +
            'created_at, updated_at FROM events'
        );
        const [products] = await connection.query(
          'SELECT id, HEX(title) AS title, HEX(description) AS description, HEX(address) AS address, price, user_id FROM products'
        );
        return { events, products };
      };
      const before = await snapshot();
      const upgrade = await sqlFile('sql/upgrades/2026-12-17-events-production-drift.sql');
      await connection.query(upgrade);

      const compared = ['events', 'products'];
      await assertMatchesCanonical(pool, 'drifted', compared);
      const after = await snapshot();
      assert.deepEqual(after, before);
      assert.equal(after.events[0].status, 'inactive');
      const [[typed]] = await connection.query(
        "SELECT event_date, registration_deadline FROM events WHERE id = 4"
      );
      assert.equal(typed.event_date.toISOString().slice(0, 10), '2026-12-10');
      assert.equal(typed.registration_deadline.toISOString().slice(0, 10), '2026-12-01');

      await connection.query(upgrade);
      await assertMatchesCanonical(pool, 'drifted', compared);
      assert.deepEqual(await snapshot(), before);
    });

    await t.test('readiness requires community_members.photo_image_id', async () => {
      const { verifyPipelineReadiness } = require(path.join(server, 'src/config/pipelineReadiness'));
      // Last: the column is not restored.
      await pool.query('ALTER TABLE community_members DROP FOREIGN KEY fk_community_members_photo');
      await pool.query('ALTER TABLE community_members DROP COLUMN photo_image_id');
      await assert.rejects(verifyPipelineReadiness({ tx: pool }), {
        code: 'PIPELINE_SCHEMA_NOT_READY'
      });
    });
  }
);
