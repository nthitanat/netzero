const assert = require('node:assert/strict');
const { mkdtemp, readFile } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const { startDatabase, applyCanonicalSchema } = require('../support/isolatedMysql.cjs');

const root = path.join(__dirname, '../..');
const server = path.join(root, 'netzero-server');
const mysqld = process.env.NETZERO_TEST_MYSQLD;
const COURSE_TABLES = [
  'course_categories',
  'courses',
  'course_images',
  'course_details',
  'course_languages',
  'course_sections',
  'course_lessons',
  'course_lesson_contents',
  'course_mini_contents'
];

const sqlFile = (relative) => readFile(path.join(server, relative), 'utf8');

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

test(
  'course tables: canonical schema, constraints, readiness and upgrade',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 120000
  },
  async (t) => {
    const scratch = await mkdtemp('/tmp/netzero-courses-schema-');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    await pool.query(
      'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
        "(1, 'a@example.test', 'x', 'A', 'A', 'user', 1)"
    );
    await pool.query(
      "INSERT INTO course_categories (id, slug, name_th, name_en, is_published) VALUES (1, 'sustainability', 'ก', 'A', 1)"
    );
    // Course 1 is a full course, course 2 a mini course and course 3 a full course for other checks.
    await pool.query(
      'INSERT INTO courses (id, public_id, category_id, delivery_type, title_en) VALUES ' +
        "(1, 'course-001', 1, 'local', 'Full'), (2, 'course-002', 1, 'mini', 'Mini'), (3, 'course-003', 1, 'local', 'Other')"
    );
    const execute = (sql, args = []) => pool.execute(sql, args);
    const image = async (courseId, role, position = null) => {
      const [result] = await pool.execute(
        'INSERT INTO course_images (course_id, role, display_position, relative_path, mime_type, size_bytes) ' +
          'VALUES (?, ?, ?, ?, ?, ?)',
        [courseId, role, position, `courses/${courseId}/${role}/${role}_x.png`, 'image/png', 10]
      );
      return result.insertId;
    };

    await t.test('canonical files create every course table', async () => {
      const [rows] = await pool.query('SHOW TABLES');
      const names = rows.map((row) => Object.values(row)[0]);
      for (const table of COURSE_TABLES) assert.ok(names.includes(table), table);
    });

    await t.test('outline guard', async () => {
      await assert.rejects(
        execute(
          "INSERT INTO course_sections (course_id, section_key, title_en) VALUES (2, 'section-1', 'Mini has none')"
        ),
        { code: 'ER_NO_REFERENCED_ROW_2' }
      );
      await assert.rejects(
        execute(
          "INSERT INTO course_mini_contents (course_id, position, content_type, body_en) VALUES (1, 1, 'reading', 'Full has none')"
        ),
        { code: 'ER_NO_REFERENCED_ROW_2' }
      );
      await execute("INSERT INTO course_sections (course_id, section_key, title_en) VALUES (1, 'section-1', 'S')");
      await execute(
        "INSERT INTO course_mini_contents (course_id, position, content_type, body_en) VALUES (2, 1, 'reading', 'Item')"
      );
      // A course that has children cannot change to the other kind.
      await assert.rejects(execute("UPDATE courses SET delivery_type = 'mini' WHERE id = 1"), {
        code: 'ER_ROW_IS_REFERENCED_2'
      });
      await assert.rejects(execute("UPDATE courses SET delivery_type = 'external' WHERE id = 2"), {
        code: 'ER_ROW_IS_REFERENCED_2'
      });
      // Switching between two full kinds keeps the outline kind and is allowed.
      await execute("UPDATE courses SET delivery_type = 'external' WHERE id = 1");
      await execute("UPDATE courses SET delivery_type = 'local' WHERE id = 1");
    });

    await t.test('published course needs a category', async () => {
      await assert.rejects(
        execute("INSERT INTO courses (public_id, delivery_type, is_published) VALUES ('course-010', 'local', 1)"),
        { code: 'ER_CHECK_CONSTRAINT_VIOLATED' }
      );
      await execute("INSERT INTO courses (public_id, delivery_type, is_published) VALUES ('course-010', 'local', 0)");
      await assert.rejects(execute('UPDATE courses SET is_published = 1 WHERE public_id = ?', ['course-010']), {
        code: 'ER_CHECK_CONSTRAINT_VIOLATED'
      });
    });

    await t.test('pattern checks', async () => {
      const bad = (sql, args) => assert.rejects(execute(sql, args), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
      await bad("INSERT INTO courses (public_id, delivery_type) VALUES ('a/b', 'local')");
      await bad("INSERT INTO course_categories (slug) VALUES ('A')");
      await bad("INSERT INTO course_categories (slug, icon) VALUES ('eco', 'Eco')");
      await bad(
        "INSERT INTO course_mini_contents (course_id, position, content_type, video_provider, video_key) VALUES (2, 9, 'video', 'youtube', 'short')"
      );
      await execute("INSERT INTO courses (public_id, delivery_type) VALUES ('chulaxl-CXLHUB00003', 'local')");
      await execute("INSERT INTO course_categories (slug, icon) VALUES ('eco-learning', 'eco_leaf')");
      await execute(
        "INSERT INTO course_mini_contents (course_id, position, content_type, video_provider, video_key) VALUES (2, 9, 'video', 'youtube', 'A_b-1234567')"
      );
    });

    await t.test('one thumbnail and one banner', async () => {
      await image(1, 'thumbnail');
      await assert.rejects(image(1, 'thumbnail'), { code: 'ER_DUP_ENTRY' });
      await image(1, 'banner');
      await assert.rejects(image(1, 'banner'), { code: 'ER_DUP_ENTRY' });
      await image(2, 'thumbnail');
      await image(1, 'video_thumbnail', 1);
      await image(1, 'video_thumbnail', 2);
    });

    await t.test('an image of another course is refused', async () => {
      await execute('INSERT INTO course_details (course_id) VALUES (1)');
      await execute('INSERT INTO course_details (course_id) VALUES (2)');
      const [[foreign]] = await pool.query(
        "SELECT id FROM course_images WHERE course_id = 2 AND role = 'thumbnail'"
      );
      await assert.rejects(
        execute('UPDATE course_details SET thumbnail_image_id = ? WHERE course_id = 1', [foreign.id]),
        { code: 'ER_NO_REFERENCED_ROW_2' }
      );
      await assert.rejects(
        execute('UPDATE course_details SET banner_image_id = ? WHERE course_id = 1', [foreign.id]),
        { code: 'ER_NO_REFERENCED_ROW_2' }
      );
      await assert.rejects(
        execute(
          "UPDATE course_mini_contents SET video_thumbnail_image_id = ? WHERE course_id = 2 AND position = 9",
          [(await pool.query("SELECT id FROM course_images WHERE course_id = 1 AND role = 'banner'"))[0][0].id]
        ),
        { code: 'ER_NO_REFERENCED_ROW_2' }
      );
      const own2 = await image(2, 'video_thumbnail', 1);
      await execute(
        'UPDATE course_mini_contents SET video_thumbnail_image_id = ? WHERE course_id = 2 AND position = 9',
        [own2]
      );
      const [[own]] = await pool.query(
        "SELECT id FROM course_images WHERE course_id = 1 AND role = 'thumbnail'"
      );
      await execute('UPDATE course_details SET thumbnail_image_id = ? WHERE course_id = 1', [own.id]);
      // An image in use cannot be deleted.
      await assert.rejects(execute('DELETE FROM course_images WHERE id = ?', [own.id]), {
        code: 'ER_ROW_IS_REFERENCED_2'
      });
    });

    await t.test('content type check', async () => {
      const bad = (sql, args) => assert.rejects(execute(sql, args), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
      await execute(
        "INSERT INTO course_lessons (course_id, section_id, lesson_key, lesson_type, title_en) " +
          "SELECT 1, id, 'lesson-1', 'video', 'L' FROM course_sections WHERE course_id = 1"
      );
      const [[lesson]] = await pool.query("SELECT id FROM course_lessons WHERE lesson_key = 'lesson-1'");
      await bad(
        "INSERT INTO course_mini_contents (course_id, position, content_type, video_key, body_en) VALUES (2, 20, 'reading', 'A_b-1234567', 'x')"
      );
      await bad(
        "INSERT INTO course_mini_contents (course_id, position, content_type, video_provider, video_key, body_th) VALUES (2, 21, 'video', 'youtube', 'A_b-1234567', 'x')"
      );
      await bad("INSERT INTO course_mini_contents (course_id, position, content_type) VALUES (2, 22, 'reading')");
      await bad(
        "INSERT INTO course_lesson_contents (lesson_id, position, content_type, video_key, body_en) VALUES (?, 1, 'reading', 'A_b-1234567', 'x')".replace(
          '?',
          lesson.id
        )
      );
      await bad(
        `INSERT INTO course_lesson_contents (lesson_id, position, content_type, video_provider, video_key, body_th) VALUES (${lesson.id}, 2, 'video', 'youtube', 'A_b-1234567', 'x')`
      );
      await execute(
        `INSERT INTO course_lesson_contents (lesson_id, position, content_type, video_provider, video_key) VALUES (${lesson.id}, 3, 'video', 'youtube', 'A_b-1234567')`
      );
      await execute(
        `INSERT INTO course_lesson_contents (lesson_id, position, content_type, body_th) VALUES (${lesson.id}, 4, 'reading', 'เนื้อหา')`
      );
    });

    await t.test('readiness requires the course tables', async () => {
      const { verifyPipelineReadiness } = require(path.join(server, 'src/config/pipelineReadiness'));
      await verifyPipelineReadiness({ tx: pool });
      for (const table of COURSE_TABLES) {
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
      const connection = await pool.getConnection();
      t.after(() => connection.release());
      await connection.query('CREATE DATABASE upgraded');
      await connection.query('USE upgraded');
      // Production's own users and communities tables, as dumped on 2026-12-17.
      await connection.query(
        await readFile(path.join(__dirname, 'fixtures/production-2026-12-17-parents.sql'), 'utf8')
      );
      const parents = async () =>
        (
          await Promise.all(
            ['users', 'communities'].map(async (table) => (await connection.query(`SHOW CREATE TABLE ${table}`))[0][0]['Create Table'])
          )
        ).join('\n');
      const parentsBefore = await parents();
      const upgrade = await sqlFile('sql/upgrades/2026-12-17-courses.sql');
      await connection.query(upgrade);
      const names = (await connection.query('SHOW TABLES'))[0].map((row) => Object.values(row)[0]).sort();
      assert.deepEqual(names, [...COURSE_TABLES, 'communities', 'users'].sort());
      const afterFirst = await describeTables(pool, 'upgraded', COURSE_TABLES);
      assert.ok(afterFirst.columns.length > COURSE_TABLES.length * 4, 'the comparison reads real tables');
      assert.deepEqual(afterFirst, await describeTables(pool, 'netzero_fixture', COURSE_TABLES));
      // A second run changes nothing.
      await connection.query(upgrade);
      assert.deepEqual(await describeTables(pool, 'upgraded', COURSE_TABLES), afterFirst);
      assert.equal(await parents(), parentsBefore);
    });
  }
);
