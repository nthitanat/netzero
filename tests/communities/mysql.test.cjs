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
    // Replaced member photos queue their files for removal.
    process.env.IMAGE_RETIREMENT_ENABLED = 'true';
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

    await t.test(
      'presets load the nine Glocal communities and the five its products reference',
      async () => {
        await applySqlFile(pool, 'netzero-server/sql/seed/insert/00-communities.sql');
        const expected = JSON.parse(
          await readFile(path.join(__dirname, 'fixtures/glocal-catalog-expected.json'), 'utf8')
        );
        const listed = expected.communitySlugs;
        const referenced = expected.productOnlyCommunitySlugs;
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
      }
    );

    await t.test('readiness requires the community schema', async () => {
      const { verifyPipelineReadiness } = fromMain('src/config/pipelineReadiness');
      await verifyPipelineReadiness({ tx: pool, imageRetirementEnabled: true });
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
        inactive: { userId: 7, role: 'seller' },
        lead5: { userId: 21, role: 'seller' },
        mate5: { userId: 22, role: 'user' },
        guest: { userId: 23, role: 'user' },
        namesake: { userId: 25, role: 'user' }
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
    const memberId = async (communityId, userId) =>
      (
        await pool.execute(
          'SELECT id FROM community_members WHERE community_id = ? AND user_id = ?',
          [communityId, userId]
        )
      )[0][0].id;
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
            category: 'fruit-vegetable',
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
        "INSERT INTO product_glocal_listings (product_id, is_published) VALUES (10, 1)"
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
      const demote = async (actor, userId) =>
        request('communities/1/members/' + (await memberId(1, userId)), {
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
      const response = await request('communities/2/members/' + (await memberId(2, 5)), {
        method: 'DELETE',
        actor: 'head2'
      });
      assert.equal(response.status, 409);
      assert.equal((await response.json()).message, 'A community must keep at least one head');
    });

    await t.test('showing a member on Glocal requires agreement and records consent', async () => {
      const row = await memberId(1, 6);
      const show = (body) =>
        request('communities/1/members/' + row, { method: 'PATCH', actor: 'head1', body });
      assert.equal((await show({ showOnGlocal: true })).status, 400);
      const shown = await show({ showOnGlocal: true, memberAgreed: true, displayOrder: 1 });
      assert.equal(shown.status, 200);
      const body = await shown.json();
      assert.equal(body.data.glocalConsent.confirmedBy, 4);
      assert.ok(!('email' in body.data));
      const [[stored]] = await pool.execute(
        'SELECT show_on_glocal, glocal_consent_by FROM community_members WHERE community_id = 1 AND user_id = 6'
      );
      assert.deepEqual({ ...stored }, { show_on_glocal: 1, glocal_consent_by: 4 });
      const selfHide = await request('communities/1/members/' + row, {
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
      // The caller's own member row, so a linked member can find it (and hide themselves).
      const [[ownRow]] = await pool.execute(
        'SELECT id, show_on_glocal FROM community_members WHERE community_id = 1 AND user_id = 4'
      );
      assert.equal(mine.data[0].memberId, ownRow.id);
      assert.equal(mine.data[0].showOnGlocal, ownRow.show_on_glocal === 1);
    });

    await t.test('Glocal listing rights follow P5', async () => {
      const save = (actor, productId, body) =>
        request('products/' + productId + '/glocal-listing', { method: 'PUT', actor, body });
      const listingBody = { isPublished: true, titleEn: 'Community weave' };
      const saved = await save('head1', 40, listingBody);
      assert.equal(saved.status, 200);
      const savedBody = (await saved.json()).data;
      assert.equal(savedBody.isPublished, true);
      assert.equal(savedBody.isPinned, false);
      assert.equal((await save('creator', 40, listingBody)).status, 403);
      assert.equal((await save('head1', 11, listingBody)).status, 403);
      assert.equal((await save('admin', 11, listingBody)).status, 200);
      const [[count]] = await pool.execute(
        'SELECT COUNT(*) AS listings FROM product_glocal_listings WHERE product_id IN (11, 40)'
      );
      assert.equal(count.listings, 2);
    });

    await t.test('only an admin pins; a head save keeps the pin', async () => {
      const save = (actor, body) =>
        request('products/40/glocal-listing', { method: 'PUT', actor, body });
      const listingBody = { isPublished: true, titleEn: 'Community weave', unitEn: 'piece' };
      // An old client's listing keys are refused, not dropped, so its save cannot clear the English copy.
      for (const legacy of [{ category: 'herb' }, { certifications: ['Handmade'] }, { unit: 'old' }]) {
        const old = await save('admin', { ...listingBody, ...legacy });
        assert.equal(old.status, 400, JSON.stringify(legacy));
      }
      const refused = await save('head1', { ...listingBody, isPinned: true });
      assert.equal(refused.status, 403);
      assert.equal((await refused.json()).message, 'Only an admin can pin a product on Glocal');
      const pinned = await save('admin', { ...listingBody, isPinned: true });
      assert.equal((await pinned.json()).data.isPinned, true);
      const kept = await save('head1', { ...listingBody, titleEn: 'Woven cloth' });
      assert.equal(kept.status, 200);
      const keptData = (await kept.json()).data;
      assert.equal(keptData.isPinned, true);
      assert.equal(keptData.titleEn, 'Woven cloth');
      assert.deepEqual(Object.keys(keptData).sort(), [
        'descriptionEn',
        'isPinned',
        'isPublished',
        'materialsEn',
        'priceNoteEn',
        'productId',
        'titleEn',
        'unitEn'
      ]);
      const [[product]] = await pool.execute(
        'SELECT category, certifications FROM products WHERE id = 40'
      );
      assert.equal(product.category, 'textile');
      assert.equal(product.certifications, null);
      const unpinned = await save('admin', { ...listingBody, isPinned: false });
      assert.equal((await unpinned.json()).data.isPinned, false);
    });

    await t.test(
      'archived communities and unpublished listings never appear in the catalog',
      async () => {
        const catalogIds = async () =>
          (await (await request('glocal/products?limit=100')).json()).data.map((item) => item.id);
        await pool.execute(
          "INSERT INTO product_glocal_listings (product_id, is_published) VALUES (12, 1)"
        );
        assert.deepEqual((await catalogIds()).sort(), [11, 12, 40]);
        const detail = await request('glocal/products/40');
        assert.equal(detail.headers.get('cache-control'), 'public, max-age=60');
        const data = (await detail.json()).data;
        assert.equal(data.price.amount, 90);
        assert.equal(data.category, 'textile');
        assert.equal(data.unit, 'piece');
        assert.equal(data.name.en, 'Community weave');
        assert.equal(data.reservable, true);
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

    // Community 5: user 21 heads it (and community 7, archived below), 22 is a member, 23 and 25
    // have no membership. Community 2's head (user 5, `head2`) is "a head of another community".
    // Rows are made through SQL so each case starts from a known row.
    let nextAccount = 30;
    const newAccount = async (names = ['Linked', 'Person']) => {
      const id = nextAccount++;
      await pool.execute(
        'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES (?, ?, ?, ?, ?, ?, 1)',
        [id, `account${id}@example.com`, 'x', names[0], names[1], 'user']
      );
      return { id, email: `account${id}@example.com` };
    };
    const newRow = async (communityId, fields = {}) => {
      const values = { display_name_en: 'Row person', ...fields };
      const columns = ['community_id', ...Object.keys(values)];
      const [result] = await pool.execute(
        `INSERT INTO community_members (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
        [communityId, ...Object.values(values)]
      );
      return result.insertId;
    };
    const rowOf = async (id) =>
      (await pool.execute('SELECT * FROM community_members WHERE id = ?', [id]))[0][0];
    const sharp = fromMain('node_modules/sharp');
    const png = await sharp({ create: { width: 8, height: 6, channels: 3, background: '#c33' } })
      .png()
      .toBuffer();
    const jpeg = await sharp({ create: { width: 9, height: 7, channels: 3, background: '#33c' } })
      .jpeg()
      .toBuffer();
    const photoForm = (buffer = png, type = 'image/png', name = 'photo.png') => {
      const form = new FormData();
      form.append('photo', new Blob([buffer], { type }), name);
      return form;
    };
    const uploadPhoto = (actor, row, form = photoForm(), communityId = 5) =>
      request(`communities/${communityId}/members/${row}/photo`, {
        method: 'PUT',
        actor,
        rawBody: form
      });
    const personFiles = async (communityId = 5) => {
      try {
        return (
          await readdir(
            path.join(process.env.UPLOAD_DIR, 'communities', String(communityId), 'person')
          )
        ).sort();
      } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
      }
    };
    const stagedFiles = async () => {
      try {
        return await readdir(path.join(process.env.UPLOAD_DIR, 'staging'));
      } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
      }
    };
    const WHO = {
      head: 'lead5',
      otherHead: 'head2',
      member: 'mate5',
      admin: 'admin',
      signedOut: undefined
    };
    // Runs a route as every kind of actor and checks each status. `call(actor)` makes its own row.
    const matrix = async (label, call, expected) => {
      for (const [who, actor] of Object.entries(WHO)) {
        const response = await call(actor);
        assert.equal(response.status, expected[who], `${label} as ${who}`);
      }
    };
    const allowedFor = (granted, status = 200) => ({
      head: granted.includes('head') ? status : 403,
      otherHead: 403,
      member: 403,
      admin: granted.includes('admin') ? status : 403,
      signedOut: 401
    });

    await t.test('member API fixtures', async () => {
      await pool.query(
        'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
          "(21, 'lead5@example.com', 'x', 'Lead', 'Five', 'seller', 1)," +
          "(22, 'mate5@example.com', 'x', 'Mate', 'Five', 'user', 1)," +
          "(23, 'guest@example.com', 'x', 'Guest', 'User', 'user', 1)," +
          "(25, 'namesake@example.com', 'x', 'Nobody', 'New', 'user', 1)," +
          "(26, 'gone@example.com', 'x', 'Gone', 'Account', 'user', 0)"
      );
      await pool.query(
        'INSERT INTO community_members (community_id, user_id, role, display_name_en) VALUES ' +
          "(5, 21, 'head', 'Lead Five'), (5, 22, 'member', 'Mate Five'), (7, 21, 'head', 'Lead Five')"
      );
    });

    await t.test('adds a profile-only member and refuses a profile-only head', async () => {
      const added = await request('communities/5/members', {
        method: 'POST',
        actor: 'lead5',
        body: {
          displayName: { th: 'ลุงดำ', en: 'Uncle Dam' },
          occupation: { en: 'Weaver' },
          isLeader: true
        }
      });
      assert.equal(added.status, 201);
      const data = (await added.json()).data;
      assert.deepEqual(
        [data.userId, data.hasAccount, data.role, data.isLeader, data.occupation.en],
        [null, false, 'member', true, 'Weaver']
      );
      const stored = await rowOf(data.memberId);
      assert.deepEqual(
        [stored.user_id, stored.role, stored.added_by, stored.show_on_glocal],
        [null, 'member', 21, 0]
      );
      const [[before]] = await pool.query('SELECT COUNT(*) AS total FROM community_members');
      for (const body of [
        { role: 'head', displayName: { th: 'หัวหน้า' } },
        { occupation: { th: 'ช่าง' } },
        { displayName: { th: ' ', en: null } }
      ]) {
        const response = await request('communities/5/members', {
          method: 'POST',
          actor: 'lead5',
          body
        });
        assert.equal(response.status, 400, JSON.stringify(body));
      }
      const [[after]] = await pool.query('SELECT COUNT(*) AS total FROM community_members');
      assert.equal(after.total, before.total);
    });

    await t.test('a profile row cannot be made a head or lose its last name', async () => {
      const row = await newRow(5, { display_name_th: 'ชื่อเดียว', display_name_en: null });
      const patch = (body) =>
        request(`communities/5/members/${row}`, { method: 'PATCH', actor: 'lead5', body });
      assert.equal((await patch({ role: 'head' })).status, 409);
      assert.equal((await patch({ displayName: { th: ' ', en: null } })).status, 400);
      const stored = await rowOf(row);
      assert.deepEqual([stored.role, stored.display_name_th], ['member', 'ชื่อเดียว']);
      assert.equal((await patch({ displayName: { en: 'Only English' } })).status, 200);
      assert.equal((await patch({ displayName: { th: '' } })).status, 200);
      assert.equal((await rowOf(row)).display_name_th, null);
    });

    await t.test('links an account without acceptance and records who linked', async () => {
      const row = await newRow(5);
      const account = await newAccount();
      const link = (actor, email, target = row) =>
        request(`communities/5/members/${target}/account`, {
          method: 'PUT',
          actor,
          body: { email }
        });
      const linked = await link('lead5', account.email);
      assert.equal(linked.status, 200);
      const data = (await linked.json()).data;
      assert.deepEqual([data.userId, data.hasAccount, data.role], [account.id, true, 'member']);
      assert.ok(!('email' in data), 'a head is never shown the account email');
      assert.ok(data.linkedAt);
      const stored = await rowOf(row);
      assert.deepEqual([stored.user_id, stored.linked_by], [account.id, 21]);
      assert.ok(stored.linked_at);
      // The account holder accepted nothing, and is a plain member.
      const CommunityMember = fromMain('src/models/CommunityMember');
      assert.equal(
        await CommunityMember.findRole({ communityId: 5, userId: account.id }),
        'member'
      );

      const other = await newRow(5);
      const again = await link('lead5', account.email, other);
      assert.equal(again.status, 409, 'an account already in the community');
      assert.equal((await rowOf(other)).user_id, null);
      const newer = await newAccount();
      assert.equal((await link('lead5', newer.email)).status, 409, 'a row that has an account');
      assert.equal((await rowOf(row)).user_id, account.id);
      const unknown = await link('lead5', 'nobody@example.com', other);
      assert.equal(unknown.status, 404);
      assert.equal((await unknown.json()).message, 'Account not found');
      assert.equal((await link('lead5', 'gone@example.com', other)).status, 404, 'inactive');
      const asAdmin = await link('admin', newer.email, other);
      assert.equal(asAdmin.status, 200);
      assert.equal((await asAdmin.json()).data.email, newer.email);
    });

    await t.test('two heads linking one account leave exactly one row linked', async () => {
      const [first, second] = [await newRow(5), await newRow(5)];
      const account = await newAccount();
      const link = (actor, row) =>
        request(`communities/5/members/${row}/account`, {
          method: 'PUT',
          actor,
          body: { email: account.email }
        });
      const statuses = (await Promise.all([link('lead5', first), link('admin', second)]))
        .map((response) => response.status)
        .sort();
      assert.deepEqual(statuses, [200, 409]);
      const [linked] = await pool.execute(
        'SELECT id FROM community_members WHERE community_id = 5 AND user_id = ?',
        [account.id]
      );
      assert.equal(linked.length, 1);
    });

    await t.test('a profile-only row grants no rights', async () => {
      await pool.query(
        'INSERT INTO products (id, title, description, price, category, type, user_id, ' +
          'stock_quantity, unassigned_stock_quantity, community_id) VALUES ' +
          "(60, 'Community five product', '', 40, 'vegetable', 'market', 1, 5, 5, 5)"
      );
      // A profile with the same name as account 25 ("Nobody New"), made before it links.
      const row = await newRow(5, { display_name_en: 'Nobody New', display_name_th: 'Nobody New' });
      const edit = () =>
        request('products/60', { method: 'PUT', actor: 'namesake', body: { title: 'Taken over' } });
      assert.equal((await edit()).status, 403);
      assert.equal((await request('communities/5/members', { actor: 'namesake' })).status, 403);
      const mine = await (await request('communities/my', { actor: 'namesake' })).json();
      assert.deepEqual(mine.data, []);
      const CommunityMember = fromMain('src/models/CommunityMember');
      assert.equal(await CommunityMember.findRole({ communityId: 5, userId: 25 }), null);
      // Linking makes the account a plain member of the community, never a head.
      const linked = await request(`communities/5/members/${row}/account`, {
        method: 'PUT',
        actor: 'lead5',
        body: { email: 'namesake@example.com' }
      });
      assert.equal(linked.status, 200);
      assert.equal((await edit()).status, 403);
      assert.equal(await productTitle(60), 'Community five product');
      assert.equal(
        (
          await request(`communities/5/members/${row}`, {
            method: 'PATCH',
            actor: 'namesake',
            body: { role: 'head' }
          })
        ).status,
        403
      );
      await request(`communities/5/members/${row}/account`, { method: 'DELETE', actor: 'admin' });
    });

    await t.test('every member route checks who is asking', async () => {
      const granted = allowedFor(['head', 'admin']);
      const base = 'communities/5/members';
      await matrix('list', (actor) => request(base, { actor }), granted);
      await matrix(
        'add profile',
        (actor) =>
          request(base, {
            method: 'POST',
            actor,
            body: { displayName: { en: 'Added by ' + actor } }
          }),
        allowedFor(['head', 'admin'], 201)
      );
      await matrix(
        'patch',
        async (actor) =>
          request(`${base}/${await newRow(5)}`, {
            method: 'PATCH',
            actor,
            body: { displayOrder: 3 }
          }),
        granted
      );
      await matrix(
        'delete',
        async (actor) => request(`${base}/${await newRow(5)}`, { method: 'DELETE', actor }),
        granted
      );
      await matrix(
        'link',
        async (actor) =>
          request(`${base}/${await newRow(5)}/account`, {
            method: 'PUT',
            actor,
            body: { email: (await newAccount()).email }
          }),
        granted
      );
      // Only an admin or the linked member unlinks: a head does not.
      await matrix(
        'unlink',
        async (actor) =>
          request(`${base}/${await newRow(5, { user_id: (await newAccount()).id })}/account`, {
            method: 'DELETE',
            actor
          }),
        allowedFor(['admin'])
      );
      await matrix('photo upload', async (actor) => uploadPhoto(actor, await newRow(5)), granted);
      await matrix(
        'photo remove (a row with no photo)',
        async (actor) => request(`${base}/${await newRow(5)}/photo`, { method: 'DELETE', actor }),
        allowedFor(['head', 'admin'], 404)
      );
      await matrix(
        'photo preview (a row with no photo)',
        async (actor) => request(`${base}/${await newRow(5)}/photo`, { actor }),
        allowedFor(['head', 'admin'], 404)
      );
      assert.deepEqual(await stagedFiles(), []);
    });

    await t.test('an archived community refuses its heads with 409 and still lists', async () => {
      await pool.execute("UPDATE communities SET status = 'archived' WHERE id = 7");
      try {
        const row = await newRow(7);
        const account = await newAccount();
        const base = 'communities/7/members';
        const asHead = (route, options = {}) => request(route, { actor: 'lead5', ...options });
        const before = await personFiles(7);
        const attempts = {
          add: await asHead(base, { method: 'POST', body: { displayName: { en: 'New' } } }),
          patch: await asHead(`${base}/${row}`, { method: 'PATCH', body: { displayOrder: 1 } }),
          remove: await asHead(`${base}/${row}`, { method: 'DELETE' }),
          link: await asHead(`${base}/${row}/account`, {
            method: 'PUT',
            body: { email: account.email }
          }),
          upload: await uploadPhoto('lead5', row, photoForm(), 7),
          photoRemove: await asHead(`${base}/${row}/photo`, { method: 'DELETE' })
        };
        for (const [name, response] of Object.entries(attempts)) {
          assert.equal(response.status, 409, name);
        }
        assert.equal((await asHead(base)).status, 200);
        assert.deepEqual(await personFiles(7), before);
        const row7 = await rowOf(row);
        assert.deepEqual([row7.user_id, row7.display_order], [null, 0]);
        const byAdmin = await request(`${base}/${row}`, {
          method: 'PATCH',
          actor: 'admin',
          body: { displayOrder: 2 }
        });
        assert.equal(byAdmin.status, 200);
      } finally {
        await pool.execute("UPDATE communities SET status = 'active' WHERE id = 7");
      }
    });

    await t.test('member photo upload replaces and retires the old photo', async () => {
      const row = await newRow(5);
      const first = await uploadPhoto('lead5', row);
      assert.equal(first.status, 200);
      const firstData = (await first.json()).data;
      assert.match(firstData.url, /\/communities\/5\/images\/\d+\?v=1$/);
      assert.equal(firstData.member.photo.url, firstData.url);
      const [[firstImage]] = await pool.execute(
        'SELECT id, role, relative_path, mime_type, width, height FROM community_images WHERE community_id = 5 AND id = (SELECT photo_image_id FROM community_members WHERE id = ?)',
        [row]
      );
      assert.equal(firstImage.role, 'person');
      assert.match(firstImage.relative_path, /^communities\/5\/person\/person_[0-9a-f-]{36}\.png$/);
      assert.deepEqual(
        [firstImage.mime_type, firstImage.width, firstImage.height],
        ['image/png', 8, 6]
      );
      assert.ok((await personFiles()).includes(path.basename(firstImage.relative_path)));

      const second = await uploadPhoto('admin', row, photoForm(jpeg, 'image/jpeg', 'new.jpg'));
      assert.equal(second.status, 200);
      const secondData = (await second.json()).data;
      // The member keeps its photo row: the same address with a higher version.
      assert.equal(secondData.url, firstData.url.replace(/\?v=1$/, '?v=2'));
      assert.equal(secondData.member.photo.url, secondData.url);
      const [[stored]] = await pool.execute(
        'SELECT photo_image_id FROM community_members WHERE id = ?',
        [row]
      );
      assert.equal(stored.photo_image_id, firstImage.id);
      const [images] = await pool.execute(
        "SELECT id, relative_path, mime_type, version FROM community_images WHERE community_id = 5 AND role = 'person' AND id = ?",
        [firstImage.id]
      );
      assert.equal(images.length, 1);
      assert.equal(images[0].version, 2);
      assert.equal(images[0].mime_type, 'image/jpeg');
      assert.notEqual(images[0].relative_path, firstImage.relative_path);
      const [retirements] = await pool.execute(
        "SELECT resource, resource_id, relative_path FROM image_retirements WHERE resource = 'community' AND relative_path = ?",
        [firstImage.relative_path]
      );
      assert.deepEqual(
        retirements.map((entry) => ({ ...entry })),
        [{ resource: 'community', resource_id: 5, relative_path: firstImage.relative_path }]
      );
      // The old file stays until the retirement grace period ends, so cached URLs keep working.
      assert.ok((await personFiles()).includes(path.basename(firstImage.relative_path)));
      assert.ok((await personFiles()).includes(path.basename(images[0].relative_path)));
    });

    await t.test('an invalid photo is a 400 and leaves nothing behind', async () => {
      const row = await newRow(5);
      const before = await personFiles();
      const [[rowsBefore]] = await pool.query('SELECT COUNT(*) AS total FROM community_images');
      const response = await uploadPhoto(
        'lead5',
        row,
        photoForm(Buffer.from('definitely not an image'), 'image/png', 'fake.png')
      );
      assert.equal(response.status, 400);
      assert.deepEqual(await personFiles(), before);
      assert.deepEqual(await stagedFiles(), []);
      const [[rowsAfter]] = await pool.query('SELECT COUNT(*) AS total FROM community_images');
      assert.equal(rowsAfter.total, rowsBefore.total);
      assert.equal((await rowOf(row)).photo_image_id, null);
    });

    await t.test('a hidden member photo is served by the signed-in preview', async () => {
      const hidden = await newRow(5, { show_on_glocal: 0 });
      assert.equal((await uploadPhoto('lead5', hidden)).status, 200);
      const preview = (actor) => request(`communities/5/members/${hidden}/photo`, { actor });
      for (const actor of ['lead5', 'admin']) {
        const response = await preview(actor);
        assert.equal(response.status, 200, actor);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.equal(response.headers.get('content-type'), 'image/png');
        assert.deepEqual(
          Buffer.from(await response.arrayBuffer()).subarray(1, 4),
          Buffer.from('PNG')
        );
      }
      for (const [actor, status] of [
        ['head2', 403],
        ['mate5', 403],
        ['guest', 403],
        [undefined, 401]
      ]) {
        const response = await preview(actor);
        assert.equal(response.status, status, String(actor));
        assert.equal(response.headers.get('cache-control'), 'no-store');
      }
      // The linked member previews their own photo, hidden or not.
      const own = await newRow(5, { user_id: 23, show_on_glocal: 0 });
      assert.equal((await uploadPhoto('admin', own)).status, 200);
      const ownPreview = await request(`communities/5/members/${own}/photo`, { actor: 'guest' });
      assert.equal(ownPreview.status, 200);
      assert.equal(ownPreview.headers.get('cache-control'), 'no-store');
      const strangers = await request(`communities/5/members/${hidden}/photo`, { actor: 'guest' });
      assert.equal(strangers.status, 403);
      // Leave the account free for the next case.
      await pool.execute('UPDATE community_members SET user_id = NULL WHERE id = ?', [own]);
    });

    await t.test('removing a photo, or its member, retires the file', async () => {
      const [[beforeCount]] = await pool.query(
        "SELECT COUNT(*) AS total FROM image_retirements WHERE resource = 'community'"
      );
      const row = await newRow(5);
      await uploadPhoto('lead5', row);
      const [[image]] = await pool.execute(
        'SELECT ci.id, ci.relative_path FROM community_images ci JOIN community_members cm ON cm.photo_image_id = ci.id WHERE cm.id = ?',
        [row]
      );
      const removed = await request(`communities/5/members/${row}/photo`, {
        method: 'DELETE',
        actor: 'lead5'
      });
      assert.equal(removed.status, 200);
      assert.equal((await removed.json()).data.photo, null);
      assert.equal((await rowOf(row)).photo_image_id, null);
      const [gone] = await pool.execute('SELECT id FROM community_images WHERE id = ?', [image.id]);
      assert.equal(gone.length, 0);

      await uploadPhoto('lead5', row);
      const [[second]] = await pool.execute(
        'SELECT ci.id, ci.relative_path FROM community_images ci JOIN community_members cm ON cm.photo_image_id = ci.id WHERE cm.id = ?',
        [row]
      );
      const deleted = await request(`communities/5/members/${row}`, {
        method: 'DELETE',
        actor: 'lead5'
      });
      assert.equal(deleted.status, 200);
      assert.equal(
        (await pool.execute('SELECT id FROM community_images WHERE id = ?', [second.id]))[0].length,
        0
      );
      const [retired] = await pool.execute(
        "SELECT relative_path FROM image_retirements WHERE resource = 'community' AND relative_path IN (?, ?)",
        [image.relative_path, second.relative_path]
      );
      assert.equal(retired.length, 2);
      const [[afterCount]] = await pool.query(
        "SELECT COUNT(*) AS total FROM image_retirements WHERE resource = 'community'"
      );
      assert.equal(afterCount.total - beforeCount.total, 2);
    });

    await t.test('retirement cleanup knows community files', async () => {
      await pool.query(
        "UPDATE image_retirements SET delete_after = TIMESTAMP '2000-01-01 00:00:00' WHERE resource = 'community'"
      );
      const { cleanup } = fromMain('src/services/ImageRetirementService');
      const dry = await cleanup({ limit: 100, dryRun: true });
      assert.ok(dry.examined >= 3);
      const summary = await cleanup({ limit: 100, dryRun: false });
      assert.equal(summary.needsReview, 0);
      assert.ok(summary.removed >= 3);
      const [left] = await pool.query(
        "SELECT id FROM image_retirements WHERE resource = 'community'"
      );
      assert.equal(left.length, 0);
    });

    await t.test('an admin unlink keeps the profile and its display', async () => {
      const account = await newAccount();
      const row = await newRow(5, {
        user_id: account.id,
        display_name_th: 'ชื่อแสดง',
        show_on_glocal: 1,
        glocal_consent_by: 21,
        linked_by: 21
      });
      const unlink = (actor, target = row) =>
        request(`communities/5/members/${target}/account`, { method: 'DELETE', actor });
      assert.equal((await unlink('lead5')).status, 403);
      assert.equal((await unlink('admin')).status, 200);
      const stored = await rowOf(row);
      assert.deepEqual(
        [
          stored.user_id,
          stored.show_on_glocal,
          stored.glocal_consent_by,
          stored.display_name_th,
          stored.linked_by
        ],
        [null, 1, 21, 'ชื่อแสดง', null]
      );
      assert.equal((await unlink('admin')).status, 409, 'nothing left to unlink');
      const nameless = await newRow(5, { user_id: (await newAccount()).id, display_name_en: null });
      const refused = await unlink('admin', nameless);
      assert.equal(refused.status, 409);
      assert.notEqual((await rowOf(nameless)).user_id, null);
    });

    await t.test('a head must be demoted before the account is unlinked', async () => {
      const row = await memberId(5, 21);
      for (const actor of ['lead5', 'admin']) {
        const response = await request(`communities/5/members/${row}/account`, {
          method: 'DELETE',
          actor
        });
        assert.equal(response.status, 409, actor);
      }
      assert.equal((await rowOf(row)).user_id, 21);
    });

    await t.test(
      'a self-unlink hides the profile, clears consent, or deletes a nameless row',
      async () => {
        const own = await memberId(5, 22);
        await pool.execute(
          'UPDATE community_members SET show_on_glocal = 1, glocal_consent_by = 21, glocal_consent_at = CURRENT_TIMESTAMP, linked_by = 21 WHERE id = ?',
          [own]
        );
        const left = await request(`communities/5/members/${own}/account`, {
          method: 'DELETE',
          actor: 'mate5'
        });
        assert.equal(left.status, 200);
        const stored = await rowOf(own);
        assert.deepEqual(
          [
            stored.user_id,
            stored.show_on_glocal,
            stored.glocal_consent_by,
            stored.glocal_consent_at,
            stored.display_name_en
          ],
          [null, 0, null, null, 'Mate Five']
        );
        assert.equal((await request('communities/5/members', { actor: 'mate5' })).status, 403);

        const nameless = await newRow(5, { user_id: 23, display_name_en: null });
        const gone = await request(`communities/5/members/${nameless}/account`, {
          method: 'DELETE',
          actor: 'guest'
        });
        assert.equal(gone.status, 200);
        assert.equal((await gone.json()).data, null);
        assert.equal(await rowOf(nameless), undefined);
      }
    );
  }
);
