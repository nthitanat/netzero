const assert = require('node:assert/strict');
const { mkdtemp, readdir, readFile } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool,
  createHttpFixture
} = require('../support/isolatedMysql.cjs');

const root = path.join(__dirname, '../..');
const seed = path.join(root, 'netzero-server/sql/seed');
const mysqld = process.env.NETZERO_TEST_MYSQLD;

async function applyFolder(pool, folder) {
  for (const name of (await readdir(folder)).filter((name) => name.endsWith('.sql')).sort()) {
    await pool.query(await readFile(path.join(folder, name), 'utf8'));
  }
}

test(
  'development fixtures replay on the canonical schema',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 60000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://fixture.example.test/netzero-api';
    const scratch = await mkdtemp('/tmp/netzero-dev-fixtures-');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    bindFixturePool(pool);
    await applyFolder(pool, path.join(seed, 'insert'));
    await applyFolder(pool, path.join(seed, 'dev/insert'));

    const [[products]] = await pool.query(
      'SELECT COUNT(*) AS count FROM products WHERE id BETWEEN 9001 AND 9012'
    );
    assert.equal(products.count, 10, "Glocal's two event items are not products");
    const [[listings]] = await pool.query(
      'SELECT COUNT(*) AS count FROM product_glocal_listings WHERE is_published = 1'
    );
    assert.equal(listings.count, 10);
    const [events] = await pool.query(
      'SELECT e.id, e.status, c.slug FROM events e JOIN communities c ON c.id = e.community_id WHERE e.id IN (9001, 9002) ORDER BY e.id'
    );
    assert.deepEqual(
      events.map((event) => [event.id, event.status, event.slug]),
      [
        [9001, 'completed', 'toga-thai-trade-innovation'],
        [9002, 'completed', 'index-creative-village']
      ]
    );
    const [[eventImages]] = await pool.query(
      'SELECT COUNT(*) AS count FROM event_images WHERE event_id IN (9001, 9002)'
    );
    assert.equal(eventImages.count, 4);
    const [[members]] = await pool.query('SELECT COUNT(*) AS count FROM community_members');
    assert.equal(members.count, 1, 'only the development head; member profiles come from the import');
    const [[shown]] = await pool.query(
      'SELECT COUNT(*) AS count FROM community_members WHERE show_on_glocal = 1'
    );
    assert.equal(shown.count, 0);
    const [[head]] = await pool.query(
      "SELECT c.slug FROM community_members cm JOIN communities c ON c.id = cm.community_id WHERE cm.user_id = 1003 AND cm.role = 'head'"
    );
    assert.equal(head.slug, 'hmong-nan-khun-sathan');
    const [[communities]] = await pool.query('SELECT COUNT(*) AS count FROM communities');
    assert.equal(communities.count, 14);
    const [[placeholders]] = await pool.query(
      "SELECT COUNT(*) AS count FROM communities WHERE name_en LIKE '%placeholder%'"
    );
    assert.equal(placeholders.count, 0);

    const request = await createHttpFixture(t, scratch, {
      actors: {},
      mounts: [
        ['glocal/products', 'glocalProduct'],
        ['communities', 'community']
      ]
    });
    const catalog = await (await request('glocal/products?limit=100')).json();
    assert.equal(catalog.count, 10);
    for (const item of catalog.data) {
      assert.ok(item.images.length > 0, 'images for ' + item.id);
      assert.equal(new Set(item.images).size, item.images.length, 'unique images ' + item.id);
    }
    const expected = JSON.parse(
      await readFile(path.join(__dirname, 'fixtures/glocal-catalog-expected.json'), 'utf8')
    );
    assert.deepEqual(
      catalog.data.filter((item) => !item.isPinned).map((item) => item.name.en),
      expected.publishedProductNames
    );
    const listed = await (await request('communities?limit=100')).json();
    assert.equal(listed.count, 14);
    assert.equal(
      listed.data.reduce((total, community) => total + community.members.length, 0),
      0
    );
  }
);
