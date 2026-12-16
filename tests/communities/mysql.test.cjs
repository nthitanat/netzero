const assert = require('node:assert/strict');
const { mkdtemp, readFile } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool
} = require('../support/isolatedMysql.cjs');

const root = path.join(__dirname, '../..');
const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;

function insertCommunity(pool, slug) {
  return pool.execute(
    "INSERT INTO communities (slug, name_th, name_en, type) VALUES (?, 'ทดสอบ', 'Test', 'community')",
    [slug]
  );
}

// Actors: 1 creator (seller), 2 outsider, 3 admin, 4 head of community 1, 5 head of community 2,
// 6 member of community 1, 7 inactive head of community 1.
// Products: 10 in community 1 and 11 without a community (both by 1), 12 in community 2 (by 3).
async function seedActors(pool) {
  await pool.query(
    'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
      "(1, 'creator@example.test', 'x', 'Cre', 'Ator', 'seller', 1)," +
      "(2, 'outsider@example.test', 'x', 'Out', 'Sider', 'user', 1)," +
      "(3, 'admin@example.test', 'x', 'Ad', 'Min', 'admin', 1)," +
      "(4, 'head1@example.test', 'x', 'Head', 'One', 'seller', 1)," +
      "(5, 'head2@example.test', 'x', 'Head', 'Two', 'seller', 1)," +
      "(6, 'member1@example.test', 'x', 'Mem', 'Ber', 'user', 1)," +
      "(7, 'inactive@example.test', 'x', 'In', 'Active', 'seller', 0)"
  );
  await pool.query(
    'INSERT INTO community_members (community_id, user_id, role) VALUES ' +
      "(1, 4, 'head'), (2, 5, 'head'), (1, 6, 'member'), (1, 7, 'head')"
  );
  await pool.query(
    'INSERT INTO products (id, title, description, price, category, type, user_id, ' +
      'stock_quantity, unassigned_stock_quantity, community_id) VALUES ' +
      "(10, 'Community one product', '', 40, 'vegetable', 'market', 1, 5, 5, 1)," +
      "(11, 'Independent product', '', 50, 'vegetable', 'market', 1, 5, 5, NULL)," +
      "(12, 'Community two product', '', 60, 'textile', 'market', 3, 5, 5, 2)"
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
    // Models capture the pool when first loaded, so bind before any model is required.
    bindFixturePool(pool);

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

    await t.test('seed actors and products', async () => {
      await seedActors(pool);
    });

    await t.test('findRole ignores an inactive head', async () => {
      const CommunityMember = fromMain('src/models/CommunityMember');
      assert.equal(await CommunityMember.findRole({ communityId: 1, userId: 4 }), 'head');
      assert.equal(await CommunityMember.findRole({ communityId: 1, userId: 6 }), 'member');
      assert.equal(await CommunityMember.findRole({ communityId: 1, userId: 7 }), null);
      assert.deepEqual(await CommunityMember.listHeadCommunityIds({ userId: 7 }), []);
      assert.deepEqual(await CommunityMember.listHeadCommunityIds({ userId: 4 }), [1]);
    });

    await t.test("findRole with lock 'share' and no tx throws", async () => {
      const CommunityMember = fromMain('src/models/CommunityMember');
      await assert.rejects(
        CommunityMember.findRole({ communityId: 1, userId: 4 }, { lock: 'share' }),
        /requires a transaction/
      );
    });

    await t.test(
      'managedProductCondition selects created and head-community products only',
      async () => {
        const CommunityMember = fromMain('src/models/CommunityMember');
        const managedIds = async (userId) => {
          const { clause, values } = CommunityMember.managedProductCondition({
            alias: 'p',
            userId
          });
          const [rows] = await pool.execute(
            `SELECT p.id FROM products p WHERE ${clause} ORDER BY p.id`,
            values
          );
          return rows.map((row) => row.id);
        };
        assert.deepEqual(await managedIds(1), [10, 11]);
        assert.deepEqual(await managedIds(4), [10]);
        assert.deepEqual(await managedIds(5), [12]);
        assert.deepEqual(await managedIds(6), []);
        assert.deepEqual(await managedIds(7), []);
        assert.throws(() =>
          CommunityMember.managedProductCondition({ alias: 'p; DROP', userId: 1 })
        );
      }
    );
  }
);
