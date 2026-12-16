const assert = require('node:assert/strict');
const { mkdtemp, readFile } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const { startDatabase, applyCanonicalSchema } = require('../support/isolatedMysql.cjs');

const root = path.join(__dirname, '../..');
const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;

function insertCommunity(pool, slug) {
  return pool.execute(
    "INSERT INTO communities (slug, name_th, name_en, type) VALUES (?, 'ทดสอบ', 'Test', 'community')",
    [slug]
  );
}

async function applySqlFile(pool, relativePath) {
  await pool.query(await readFile(path.join(root, relativePath), 'utf8'));
}

test(
  'isolated MySQL exercises communities, members and community rights',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 60000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://fixture.example.test/netzero-api';
    const scratch = await mkdtemp('/tmp/netzero-communities-');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);

    await t.test('slug check rejects reserved, numeric and malformed slugs', async () => {
      for (const slug of ['my', '123', 'Bad Slug', '-x', 'x-']) {
        await assert.rejects(insertCommunity(pool, slug), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
      }
      await insertCommunity(pool, 'hmong-nan-khun-sathan');
      await pool.execute('DELETE FROM communities');
    });

    await t.test('presets load the nine Glocal communities', async () => {
      await applySqlFile(pool, 'netzero-server/sql/seed/insert/00-communities.sql');
      const glocal = JSON.parse(
        await readFile(
          path.join(root, '../glocal-project/src/lib/catalog/data/communities.json'),
          'utf8'
        )
      );
      const [rows] = await pool.execute('SELECT id, slug, status FROM communities ORDER BY id');
      assert.deepEqual(
        rows.map((row) => row.slug),
        glocal.map((community) => community.slug)
      );
      assert.deepEqual(
        rows.map((row) => row.id),
        [1, 2, 3, 4, 5, 6, 7, 8, 9]
      );
      assert.ok(rows.every((row) => row.status === 'active'));
    });

    await t.test('readiness requires the community schema', async () => {
      const { verifyPipelineReadiness } = fromMain('src/config/pipelineReadiness');
      await verifyPipelineReadiness({ tx: pool, productImageRetirementEnabled: true });
      await pool.query('RENAME TABLE product_glocal_listings TO pgl_hidden');
      try {
        await assert.rejects(verifyPipelineReadiness({ tx: pool }), {
          code: 'PIPELINE_SCHEMA_NOT_READY'
        });
      } finally {
        await pool.query('RENAME TABLE pgl_hidden TO product_glocal_listings');
      }
    });
  }
);
