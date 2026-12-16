const assert = require('node:assert/strict');
const { mkdir, mkdtemp, readdir, readFile } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool,
  createHttpFixture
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
    timeout: 120000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://fixture.example.test/netzero-api';
    const scratch = await mkdtemp('/tmp/netzero-communities-');
    // Set before config/env loads, so uploads never reach the development files folder.
    process.env.UPLOAD_DIR = path.join(scratch, 'uploads');
    await mkdir(process.env.UPLOAD_DIR);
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

    await t.test('presets load the nine Glocal communities and the five its products reference', async () => {
      await applySqlFile(pool, 'netzero-server/sql/seed/insert/00-communities.sql');
      const glocalData = path.join(root, '../glocal-project/src/lib/catalog/data');
      const glocal = JSON.parse(await readFile(path.join(glocalData, 'communities.json'), 'utf8'));
      const products = JSON.parse(await readFile(path.join(glocalData, 'products.json'), 'utf8'));
      const listed = glocal.map((community) => community.slug);
      const referenced = [...new Set(products.map((product) => product.communityId))].filter(
        (slug) => !listed.includes(slug)
      );
      const [rows] = await pool.execute('SELECT id, slug, status FROM communities ORDER BY id');
      assert.deepEqual(
        rows.map((row) => row.slug),
        [...listed, ...referenced]
      );
      assert.deepEqual(
        rows.map((row) => row.id),
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]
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

    const request = await createHttpFixture(t, scratch, {
      actors: {
        creator: { userId: 1, role: 'seller' },
        outsider: { userId: 2, role: 'user' },
        admin: { userId: 3, role: 'admin' },
        head1: { userId: 4, role: 'seller' },
        head2: { userId: 5, role: 'seller' },
        member1: { userId: 6, role: 'user' },
        inactive: { userId: 7, role: 'seller' }
      },
      mounts: [
        ['products', 'product'],
        ['events', 'event'],
        ['user-events', 'userEvent'],
        ['event-products', 'eventProduct'],
        ['reservations', 'reservation'],
        ['communities', 'community'],
        ['glocal/products', 'glocalProduct']
      ]
    });
    const productTitle = async (productId) =>
      (await pool.execute('SELECT title FROM products WHERE id = ?', [productId]))[0][0].title;

    await t.test('heads edit their community products and nobody else does', async () => {
      const edit = (actor) =>
        request('products/10', { method: 'PUT', actor, body: { title: 'Edited by ' + actor } });
      assert.equal((await edit('head1')).status, 200);
      assert.equal(await productTitle(10), 'Edited by head1');
      for (const actor of ['head2', 'member1', 'inactive', 'outsider']) {
        assert.equal((await edit(actor)).status, 403, actor);
      }
      assert.equal(await productTitle(10), 'Edited by head1');
    });

    await t.test('a head of another community gets 403 and no file', async () => {
      const sharp = fromMain('node_modules/sharp');
      const png = await sharp({
        create: { width: 4, height: 4, channels: 3, background: '#2a7' }
      })
        .png()
        .toBuffer();
      const upload = (actor) => {
        const form = new FormData();
        form.append('cover', new Blob([png], { type: 'image/png' }), 'cover.png');
        return request('products/10/upload/cover', { method: 'POST', actor, rawBody: form });
      };
      assert.equal((await upload('head1')).status, 200);
      const folder = path.join(process.env.UPLOAD_DIR, 'products/cover/10');
      const afterHead = await readdir(folder);
      assert.equal(afterHead.length, 1);
      assert.equal((await upload('head2')).status, 403);
      assert.deepEqual(await readdir(folder), afterHead);
    });

    await t.test('/products/my includes head-community products', async () => {
      const mine = async (actor) =>
        (await (await request('products/my', { actor })).json()).data.map((item) => item.id);
      assert.deepEqual(await mine('head1'), [10]);
      assert.deepEqual(await mine('outsider'), []);
      assert.deepEqual((await mine('creator')).sort(), [10, 11]);
    });

    await t.test('only members put products into a community', async () => {
      await pool.execute(
        "INSERT INTO communities (id, slug, name_th, name_en, status) VALUES (20, 'archived-one', 'เก็บ', 'Archived', 'archived')"
      );
      const create = (actor, communityId) =>
        request('products', {
          method: 'POST',
          actor,
          body: {
            title: 'New item',
            description: '',
            price: 30,
            category: 'vegetable',
            type: 'market',
            community_id: communityId
          }
        });
      const created = await create('member1', 1);
      assert.equal(created.status, 201);
      const body = await created.json();
      assert.equal(body.data.community_id, 1);
      assert.equal(body.data.community.slug, 'chula-glocalized-market-community');
      assert.equal((await create('outsider', 1)).status, 403);
      assert.equal((await create('admin', 20)).status, 409);
    });

    await t.test('a demotion committed mid-write stops the write', async () => {
      const before = await productTitle(10);
      const demotion = await pool.getConnection();
      try {
        await demotion.beginTransaction();
        await demotion.query(
          "UPDATE community_members SET role = 'member' WHERE community_id = 1 AND user_id = 4"
        );
        const pending = request('products/10', {
          method: 'PUT',
          actor: 'head1',
          body: { title: 'During demotion' }
        });
        let isWaiting = false;
        for (let attempt = 0; attempt < 100 && !isWaiting; attempt += 1) {
          const [[row]] = await pool.query(
            'SELECT COUNT(*) AS waits FROM performance_schema.data_lock_waits'
          );
          isWaiting = row.waits > 0;
          if (!isWaiting) await delay(20);
        }
        assert.ok(isWaiting, 'the write did not wait for the membership row');
        await demotion.commit();
        const response = await pending;
        assert.equal(response.status, 403);
        assert.equal(await productTitle(10), before);
      } finally {
        demotion.release();
        await pool.execute(
          "UPDATE community_members SET role = 'head' WHERE community_id = 1 AND user_id = 4"
        );
      }
    });

    await t.test('moving a product unpublishes its listing', async () => {
      await pool.execute(
        "INSERT INTO product_glocal_listings (product_id, is_published, glocal_category) VALUES (10, 1, 'vegetable')"
      );
      const move = (actor) =>
        request('products/10', { method: 'PUT', actor, body: { community_id: 2 } });
      assert.equal((await move('head1')).status, 403);
      const [[stillPublished]] = await pool.execute(
        'SELECT is_published FROM product_glocal_listings WHERE product_id = 10'
      );
      assert.equal(stillPublished.is_published, 1);
      assert.equal((await move('admin')).status, 200);
      const [[listing]] = await pool.execute(
        'SELECT is_published FROM product_glocal_listings WHERE product_id = 10'
      );
      assert.equal(listing.is_published, 0);
      const [[product]] = await pool.execute(
        'SELECT community_id, stock_quantity, unassigned_stock_quantity FROM products WHERE id = 10'
      );
      assert.deepEqual(
        { ...product },
        { community_id: 2, stock_quantity: 5, unassigned_stock_quantity: 5 }
      );
    });

    await t.test('heads manage their community events', async () => {
      await pool.query(
        'INSERT INTO events (id, title, event_date, organizer_user_id, community_id, status) VALUES ' +
          "(30, 'Community one fair', '2030-01-01 10:00:00', 1, 1, 'active')," +
          "(32, 'Community one market', '2030-02-01 10:00:00', 3, 1, 'active')," +
          "(33, 'Independent event', '2030-03-01 10:00:00', 1, NULL, 'active')"
      );
      const edit = (actor) =>
        request('events/30', { method: 'PUT', actor, body: { title: 'Edited by ' + actor } });
      assert.equal((await edit('head1')).status, 200);
      assert.equal((await edit('head2')).status, 403);
      assert.equal((await edit('member1')).status, 403);
      assert.equal((await edit('creator')).status, 200);
      const cancel = await request('events/30/cancel', { method: 'PUT', actor: 'head1' });
      assert.equal(cancel.status, 200);
      assert.equal((await request('events/30', { method: 'DELETE', actor: 'head2' })).status, 403);
      assert.equal((await request('events/30', { method: 'DELETE', actor: 'head1' })).status, 200);
      const [rows] = await pool.execute('SELECT id FROM events WHERE id = 30');
      assert.equal(rows.length, 0);
    });

    await t.test('/events/my lists community events for a head', async () => {
      const mine = async (actor) =>
        (await (await request('events/my', { actor })).json()).data.map((item) => item.id);
      assert.deepEqual(await mine('head1'), [32]);
      assert.deepEqual(await mine('creator'), [33]);
      assert.deepEqual(await mine('outsider'), []);
      const detail = await (await request('events/32')).json();
      assert.equal(detail.data.community_id, 1);
      assert.equal(detail.data.community.slug, 'chula-glocalized-market-community');
    });

    await t.test('heads see participants of community events', async () => {
      const participants = (actor) => request('user-events/event/32/users', { actor });
      assert.equal((await participants('head1')).status, 200);
      assert.equal((await participants('head2')).status, 403);
      assert.equal((await participants('outsider')).status, 403);
    });

    await t.test('an event moves only into a community the actor heads', async () => {
      const move = (actor, communityId) =>
        request('events/32', { method: 'PUT', actor, body: { community_id: communityId } });
      assert.equal((await move('head1', 2)).status, 403);
      assert.equal((await move('admin', 2)).status, 200);
      const [[row]] = await pool.execute('SELECT community_id FROM events WHERE id = 32');
      assert.equal(row.community_id, 2);
    });

    await t.test('cross-community event product flow', async () => {
      await pool.query(
        'INSERT INTO products (id, title, description, price, category, type, user_id, ' +
          'stock_quantity, unassigned_stock_quantity, community_id) VALUES ' +
          "(40, 'Community one weave', '', 90, 'textile', 'market', 1, 5, 5, 1)"
      );
      await pool.query(
        'INSERT INTO events (id, title, event_date, organizer_user_id, community_id, status) ' +
          "VALUES (41, 'Community two fair', '2030-04-01 10:00:00', 3, 2, 'active')"
      );
      const added = await request('event-products', {
        method: 'POST',
        actor: 'head1',
        body: { event_id: 41, product_id: 40, event_price: 95, stock_quantity: 2 }
      });
      assert.equal(added.status, 201);
      const [[pending]] = await pool.execute(
        'SELECT id, status FROM event_products WHERE event_id = 41 AND product_id = 40'
      );
      assert.equal(pending.status, 'pending');
      const confirm = (actor) =>
        request('event-products/' + pending.id, {
          method: 'PUT',
          actor,
          body: { status: 'confirmed' }
        });
      assert.equal((await confirm('head1')).status, 403);
      assert.equal((await confirm('head2')).status, 200);
      const [[confirmed]] = await pool.execute('SELECT status FROM event_products WHERE id = ?', [
        pending.id
      ]);
      assert.equal(confirmed.status, 'confirmed');
      assert.equal(
        (await request('event-products/' + pending.id, { method: 'DELETE', actor: 'outsider' }))
          .status,
        403
      );
    });

    const reserve = (actor, body) => request('reservations', { method: 'POST', actor, body });

    await t.test(
      'a head confirms a community product reservation another head cannot see',
      async () => {
        const created = await reserve('outsider', {
          product_id: 40,
          quantity: 1,
          reserved_unit_price: 90,
          option_of_delivery: 'delivery'
        });
        assert.equal(created.status, 201);
        const reservationId = (await created.json()).data.reservation_id;
        assert.equal(
          (await request('reservations/' + reservationId, { actor: 'head2' })).status,
          403
        );
        assert.equal(
          (await request('reservations/' + reservationId, { actor: 'head1' })).status,
          200
        );
        const confirmed = await request('reservations/' + reservationId + '/confirm', {
          method: 'POST',
          actor: 'head1'
        });
        assert.equal(confirmed.status, 200);
        const [[stock]] = await pool.execute('SELECT stock_quantity FROM products WHERE id = 40');
        assert.equal(stock.stock_quantity, 4);
      }
    );

    await t.test('a head cannot reserve a community product', async () => {
      const response = await reserve('head1', {
        product_id: 40,
        quantity: 1,
        reserved_unit_price: 90,
        option_of_delivery: 'delivery'
      });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).message, 'Cannot reserve your own product');
    });

    await t.test(
      'event reservations hide buyer details for products the viewer does not manage',
      async () => {
        await pool.query(
          'INSERT INTO event_products (event_id, product_id, event_price, stock_quantity, status) ' +
            "VALUES (41, 12, 60, 2, 'confirmed')"
        );
        await pool.query(
          'UPDATE products SET unassigned_stock_quantity = unassigned_stock_quantity - 2 WHERE id = 12'
        );
        for (const [productId, price] of [
          [40, 90],
          [12, 60]
        ]) {
          const response = await reserve('outsider', {
            product_id: productId,
            event_id: 41,
            quantity: 1,
            reserved_unit_price: price,
            option_of_delivery: 'event',
            shipping_address: 'Buyer street 1'
          });
          assert.equal(response.status, 201, 'reserve product ' + productId);
        }
        const listed = await request('reservations/event/41', { actor: 'head2' });
        assert.equal(listed.status, 200);
        assert.equal(listed.headers.get('cache-control'), 'no-store');
        const rows = (await listed.json()).data;
        const byProduct = Object.fromEntries(rows.map((row) => [row.product_id, row]));
        assert.equal(byProduct[12].customer.email, 'outsider@example.test');
        assert.equal(byProduct[12].shipping_address, 'Buyer street 1');
        assert.equal(byProduct[40].customer, null);
        assert.equal(byProduct[40].user_id, null);
        assert.equal(byProduct[12].user_id, 2);
        assert.equal(byProduct[40].shipping_address, null);
        assert.equal(byProduct[40].quantity, 1);
        assert.equal((await request('reservations/event/41', { actor: 'outsider' })).status, 403);
      }
    );

    await t.test('my-products and stats include community products', async () => {
      const mine = await (await request('reservations/my-products', { actor: 'head1' })).json();
      assert.ok(mine.data.length >= 2);
      assert.ok(mine.data.every((row) => row.product_id === 40));
      const stats = await (await request('reservations/stats', { actor: 'head1' })).json();
      assert.equal(stats.data.total_reservations, mine.data.length);
      const outsider = await (
        await request('reservations/my-products', { actor: 'outsider' })
      ).json();
      assert.deepEqual(outsider.data, []);
    });

    await t.test('two heads demoting each other concurrently leave one head', async () => {
      await pool.query(
        "INSERT INTO community_members (community_id, user_id, role) VALUES (1, 5, 'head')"
      );
      const demote = (actor, userId) =>
        request('communities/1/members/' + userId, {
          method: 'PATCH',
          actor,
          body: { role: 'member' }
        });
      const statuses = (await Promise.all([demote('head1', 5), demote('head2', 4)]))
        .map((response) => response.status)
        .sort();
      assert.deepEqual(statuses, [200, 403]);
      const [heads] = await pool.query(
        "SELECT cm.user_id FROM community_members cm JOIN users u ON u.id = cm.user_id AND u.isActive = 1 WHERE cm.community_id = 1 AND cm.role = 'head'"
      );
      assert.equal(heads.length, 1);
      await pool.query(
        "UPDATE community_members SET role = 'head' WHERE community_id = 1 AND user_id = 4"
      );
      await pool.query('DELETE FROM community_members WHERE community_id = 1 AND user_id = 5');
    });

    await t.test('the last active head cannot leave', async () => {
      const response = await request('communities/2/members/5', {
        method: 'DELETE',
        actor: 'head2'
      });
      assert.equal(response.status, 409);
      assert.equal((await response.json()).message, 'A community must keep at least one head');
    });

    await t.test('showing a member on Glocal requires agreement and records consent', async () => {
      const show = (body) =>
        request('communities/1/members/6', { method: 'PATCH', actor: 'head1', body });
      assert.equal((await show({ showOnGlocal: true })).status, 400);
      const shown = await show({ showOnGlocal: true, memberAgreed: true, displayOrder: 1 });
      assert.equal(shown.status, 200);
      const body = await shown.json();
      assert.equal(body.data.glocalConsent.confirmedBy, 4);
      assert.ok(!('email' in body.data));
      const [[row]] = await pool.execute(
        'SELECT show_on_glocal, glocal_consent_by FROM community_members WHERE community_id = 1 AND user_id = 6'
      );
      assert.deepEqual({ ...row }, { show_on_glocal: 1, glocal_consent_by: 4 });
      const selfHide = await request('communities/1/members/6', {
        method: 'PATCH',
        actor: 'member1',
        body: { displayOrder: 5 }
      });
      assert.equal(selfHide.status, 403);
    });

    await t.test('inactive members disappear from the public list', async () => {
      await pool.execute(
        'UPDATE community_members SET show_on_glocal = 1 WHERE community_id = 1 AND user_id = 7'
      );
      const response = await request('communities');
      assert.equal(response.headers.get('cache-control'), 'public, max-age=60');
      const community = (await response.json()).data.find((item) => item.id === 1);
      assert.deepEqual(
        community.members.map((member) => member.displayName.en),
        ['Mem Ber']
      );
      assert.ok(!('userId' in community.members[0]));
      const bySlug = await (await request('communities/chula-glocalized-market-community')).json();
      assert.equal(bySlug.data.members.length, 1);
    });

    await t.test('add by email: unknown 404, duplicate 409', async () => {
      await pool.query(
        "INSERT INTO users (id, email, password, firstName, lastName, role) VALUES (8, 'newcomer@example.com', 'x', 'New', 'Comer', 'user')"
      );
      const add = (email) =>
        request('communities/1/members', {
          method: 'POST',
          actor: 'head1',
          body: { email, role: 'member' }
        });
      assert.equal((await add('nobody@example.com')).status, 404);
      const added = await add('newcomer@example.com');
      assert.equal(added.status, 201);
      assert.equal((await added.json()).data.userId, 8);
      assert.equal((await add('newcomer@example.com')).status, 409);
      const [[row]] = await pool.execute(
        'SELECT added_by FROM community_members WHERE community_id = 1 AND user_id = 8'
      );
      assert.equal(row.added_by, 4);
      const mine = await (await request('communities/my', { actor: 'head1' })).json();
      assert.deepEqual(
        mine.data.map((membership) => [membership.community.id, membership.role]),
        [[1, 'head']]
      );
    });

    await t.test('Glocal listing rights follow P5', async () => {
      const save = (actor, productId, body) =>
        request('products/' + productId + '/glocal-listing', { method: 'PUT', actor, body });
      const listingBody = {
        category: 'textile',
        isPublished: true,
        titleEn: 'Community weave',
        certifications: ['Handmade']
      };
      const saved = await save('head1', 40, listingBody);
      assert.equal(saved.status, 200);
      assert.equal((await saved.json()).data.isPublished, true);
      const resaved = await save('head1', 40, { ...listingBody, isPinned: true });
      assert.equal((await resaved.json()).data.isPinned, true);
      assert.equal((await save('creator', 40, listingBody)).status, 403);
      assert.equal((await save('head1', 11, listingBody)).status, 403);
      assert.equal((await save('admin', 11, listingBody)).status, 200);
      const read = await (await request('products/40/glocal-listing', { actor: 'head1' })).json();
      assert.deepEqual(read.data.certifications, ['Handmade']);
      const [[count]] = await pool.execute(
        'SELECT COUNT(*) AS listings FROM product_glocal_listings WHERE product_id IN (11, 40)'
      );
      assert.equal(count.listings, 2);
    });

    await t.test(
      'archived communities and unpublished listings never appear in the catalog',
      async () => {
        const catalogIds = async () =>
          (await (await request('glocal/products?limit=100')).json()).data.map((item) => item.id);
        await pool.execute(
          "INSERT INTO product_glocal_listings (product_id, is_published, glocal_category) VALUES (12, 1, 'textile')"
        );
        assert.deepEqual((await catalogIds()).sort(), [11, 12, 40]);
        const detail = await request('glocal/products/40');
        assert.equal(detail.headers.get('cache-control'), 'public, max-age=60');
        const data = (await detail.json()).data;
        assert.equal(data.price.amount, 90);
        assert.equal(data.community.slug, 'chula-glocalized-market-community');
        for (const key of ['user_id', 'owner', 'email', 'address', 'coordinate']) {
          assert.ok(!(key in data), key);
        }
        await pool.execute("UPDATE communities SET status = 'archived' WHERE id = 2");
        try {
          assert.deepEqual((await catalogIds()).sort(), [11, 40]);
          assert.equal((await request('glocal/products/12')).status, 404);
        } finally {
          await pool.execute("UPDATE communities SET status = 'active' WHERE id = 2");
        }
        assert.equal((await request('glocal/products/10')).status, 404);
        assert.equal((await request('glocal/products/999')).status, 404);
      }
    );

    await t.test('admins list every community with its active head count', async () => {
      await pool.execute("UPDATE communities SET status = 'archived' WHERE id = 3");
      try {
        assert.equal(
          (await request('communities/admin/list?limit=100', { actor: 'head1' })).status,
          403
        );
        const listed = await request('communities/admin/list?limit=100', { actor: 'admin' });
        assert.equal(listed.status, 200);
        assert.equal(listed.headers.get('cache-control'), 'no-store');
        const byId = Object.fromEntries((await listed.json()).data.map((item) => [item.id, item]));
        assert.equal(byId[3].status, 'archived');
        assert.equal(byId[3].activeHeadCount, 0);
        assert.equal(byId[1].activeHeadCount, 1);
        assert.equal(byId[2].activeHeadCount, 1);
      } finally {
        await pool.execute("UPDATE communities SET status = 'active' WHERE id = 3");
      }
    });

    await t.test(
      'an event move committed while a product is added decides with the new community',
      async () => {
        await pool.query(
          'INSERT INTO products (id, title, description, price, category, type, user_id, ' +
            'stock_quantity, unassigned_stock_quantity, community_id) VALUES ' +
            "(52, 'Community one honey', '', 70, 'food-beverage', 'market', 1, 3, 3, 1)"
        );
        await pool.query(
          'INSERT INTO events (id, title, event_date, organizer_user_id, community_id, status) ' +
            "VALUES (50, 'Moving fair', '2030-05-01 10:00:00', 3, 1, 'active')"
        );
        const mover = await pool.getConnection();
        try {
          await mover.beginTransaction();
          await mover.query('UPDATE events SET community_id = 2 WHERE id = 50');
          const pending = request('event-products', {
            method: 'POST',
            actor: 'head1',
            body: { event_id: 50, product_id: 52, event_price: 75, stock_quantity: 0 }
          });
          let isWaiting = false;
          for (let attempt = 0; attempt < 100 && !isWaiting; attempt += 1) {
            const [[row]] = await pool.query(
              'SELECT COUNT(*) AS waits FROM performance_schema.data_lock_waits'
            );
            isWaiting = row.waits > 0;
            if (!isWaiting) await delay(20);
          }
          assert.ok(isWaiting, 'the event rights check did not wait for the moving event');
          await mover.commit();
          assert.equal((await pending).status, 201);
          const [[added]] = await pool.execute(
            'SELECT status FROM event_products WHERE event_id = 50 AND product_id = 52'
          );
          assert.equal(added.status, 'pending');
        } finally {
          mover.release();
        }
      }
    );
  }
);
