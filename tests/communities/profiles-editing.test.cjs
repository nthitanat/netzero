const assert = require('node:assert/strict');
const { mkdir, mkdtemp } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool,
  createHttpFixture
} = require('../support/isolatedMysql.cjs');

const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;
const KEY = 'dQw4w9WgXcQ';
const STALE = 'This page was changed by someone else';

// Users: 1 head of community 1 (X), 2 head of community 2 (Y), 3 plain member of X, 4 admin,
// 5 outsider, 6 inactive head of X, 7 head of the archived community 3.
// Communities: 1 and 2 active, 3 archived.
async function seed(pool) {
  await pool.query(
    'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
      "(1, 'headx@example.test', 'x', 'Head', 'X', 'seller', 1)," +
      "(2, 'heady@example.test', 'x', 'Head', 'Y', 'seller', 1)," +
      "(3, 'member@example.test', 'x', 'Mem', 'Ber', 'user', 1)," +
      "(4, 'admin@example.test', 'x', 'Ad', 'Min', 'admin', 1)," +
      "(5, 'outsider@example.test', 'x', 'Out', 'Sider', 'user', 1)," +
      "(6, 'inactive@example.test', 'x', 'In', 'Active', 'seller', 0)," +
      "(7, 'archivedhead@example.test', 'x', 'Arch', 'Head', 'seller', 1)"
  );
  await pool.query(
    'INSERT INTO communities (id, slug, name_th, name_en, type, status) VALUES ' +
      "(1, 'alpha', 'อัลฟา', 'Alpha', 'community', 'active')," +
      "(2, 'beta', 'เบตา', 'Beta', 'community', 'active')," +
      "(3, 'gamma', 'แกมมา', 'Gamma', 'community', 'archived')"
  );
  await pool.query(
    'INSERT INTO community_members (community_id, user_id, role) VALUES ' +
      "(1, 1, 'head'), (2, 2, 'head'), (1, 3, 'member'), (1, 6, 'head'), (3, 7, 'head')"
  );
}

test(
  'isolated MySQL enforces the community profile editing rules',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 180000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    const scratch = await mkdtemp('/tmp/netzero-profile-editing-');
    process.env.UPLOAD_DIR = path.join(scratch, 'uploads');
    await mkdir(process.env.UPLOAD_DIR);
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    // Services capture the transaction runner when first loaded, so bind before requiring routes.
    bindFixturePool(pool);
    await seed(pool);
    fromMain('src/config/env').communityImages.retirementEnabled = true;

    const request = await createHttpFixture(t, scratch, {
      actors: {
        headX: { userId: 1, role: 'seller' },
        headY: { userId: 2, role: 'seller' },
        member: { userId: 3, role: 'user' },
        admin: { userId: 4, role: 'admin' },
        outsider: { userId: 5, role: 'user' },
        inactive: { userId: 6, role: 'seller' },
        archivedHead: { userId: 7, role: 'seller' }
      },
      mounts: [
        ['communities', 'communityProfile'],
        ['communities', 'community']
      ]
    });
    const call = async (route, options) => {
      const response = await request(route, options);
      const text = await response.text();
      return {
        status: response.status,
        headers: response.headers,
        body: text ? JSON.parse(text) : {}
      };
    };
    const rows = async (sql, values = []) => (await pool.execute(sql, values))[0];
    const editor = (communityId, actor = 'admin') =>
      call(`communities/${communityId}/profile`, { actor });
    const counts = async () =>
      (
        await rows(
          'SELECT (SELECT COUNT(*) FROM community_profiles) AS profiles, ' +
            '(SELECT COUNT(*) FROM community_timeline_items) AS timeline, ' +
            '(SELECT COUNT(*) FROM community_videos) AS videos, ' +
            '(SELECT COUNT(*) FROM community_links) AS links'
        )
      )[0];
    const insertImage = async (communityId, role) =>
      (
        await pool.execute(
          'INSERT INTO community_images (community_id, role, display_position, relative_path, ' +
            'mime_type, size_bytes, width, height) VALUES (?, ?, ?, ?, ?, 10, 800, 600)',
          [
            communityId,
            role,
            role === 'gallery' ? 1 : null,
            `communities/${communityId}/${role}/${role}_${Math.random().toString(16).slice(2)}.jpg`,
            'image/jpeg'
          ]
        )
      )[0].insertId;

    await t.test('the editor page starts as defaults at version 0 and creates no row', async () => {
      const response = await editor(1, 'headX');
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const { data } = response.body;
      assert.deepEqual(data.community, {
        id: 1,
        slug: 'alpha',
        name: { th: 'อัลฟา', en: 'Alpha' },
        status: 'active'
      });
      assert.deepEqual(data.profile, {
        tagline: { th: null, en: null },
        story: { th: null, en: null },
        storyDetails: { th: null, en: null },
        schedule: { th: null, en: null },
        establishedYear: null,
        registrationOpen: false,
        glocalStatus: 'draft',
        isFeatured: false,
        glocalOrder: 0,
        version: 0,
        publishedAt: null
      });
      assert.deepEqual([data.images, data.timeline, data.videos, data.links], [[], [], [], []]);
      assert.equal((await counts()).profiles, 0);
      assert.equal((await editor(99)).status, 404);
    });

    // Every route, for every kind of caller. Denied callers must change nothing.
    await t.test('authorization matrix for every route', async () => {
      const item = (
        await call('communities/1/timeline', {
          method: 'POST',
          actor: 'admin',
          body: { periodLabel: '2020', title: { th: 'หนึ่ง' } }
        })
      ).body.data;
      const video = (
        await call('communities/1/videos', {
          method: 'POST',
          actor: 'admin',
          body: { url: KEY, title: { th: 'วิดีโอ' } }
        })
      ).body.data;
      const link = (
        await call('communities/1/links', {
          method: 'POST',
          actor: 'admin',
          body: { kind: 'website', value: 'https://example.com' }
        })
      ).body.data;
      const routes = [
        ['GET', 'profile', undefined],
        ['PATCH', 'profile', { version: 0, tagline: { th: 'ใหม่' } }],
        ['POST', 'timeline', { periodLabel: '2021', title: { th: 'สอง' } }],
        ['PATCH', `timeline/${item.id}`, { periodLabel: 'changed' }],
        ['PUT', 'timeline/order', { ids: [item.id] }],
        ['POST', 'videos', { url: 'abcdefghijk', title: { th: 'อีก' } }],
        ['PATCH', `videos/${video.id}`, { title: { en: 'changed' } }],
        ['PUT', 'videos/order', { ids: [video.id] }],
        ['POST', 'links', { kind: 'phone', value: '081 234 5678' }],
        ['PATCH', `links/${link.id}`, { isPublic: false }],
        ['PUT', 'links/order', { ids: [link.id] }],
        ['DELETE', `timeline/${item.id}`, undefined],
        ['DELETE', `videos/${video.id}`, undefined],
        ['DELETE', `links/${link.id}`, undefined]
      ];
      const before = await counts();
      const snapshot = async () => [
        await rows('SELECT * FROM community_profiles ORDER BY community_id'),
        await rows('SELECT * FROM community_timeline_items ORDER BY id'),
        await rows('SELECT * FROM community_videos ORDER BY id'),
        await rows('SELECT * FROM community_links ORDER BY id')
      ];
      const stored = await snapshot();
      const denied = [
        ['signed out', undefined, 401],
        ['head of Y', 'headY', 403],
        ['plain member', 'member', 403],
        ['outsider', 'outsider', 403],
        ['inactive head', 'inactive', 403]
      ];
      for (const [who, actor, status] of denied) {
        for (const [method, route, body] of routes) {
          const response = await call(`communities/1/${route}`, { method, actor, body });
          assert.equal(response.status, status, `${who} ${method} ${route}`);
          assert.equal(response.headers.get('cache-control'), 'no-store');
        }
        const glocal = await call('communities/1/glocal', {
          method: 'PATCH',
          actor,
          body: { isFeatured: true }
        });
        assert.equal(glocal.status, status, `${who} PATCH glocal`);
      }
      assert.deepEqual(await snapshot(), stored, 'a denied request changed something');
      assert.deepEqual(await counts(), before);

      // The head of the community may use every route but the Glocal settings; an admin may use all.
      const headGlocal = await call('communities/1/glocal', {
        method: 'PATCH',
        actor: 'headX',
        body: { isFeatured: true }
      });
      assert.equal(headGlocal.status, 403);
      assert.deepEqual(await snapshot(), stored);
      for (const actor of ['headX', 'admin']) {
        let version = (await editor(1, actor)).body.data.profile.version;
        for (const [method, route, body] of routes.slice(0, 11)) {
          let sent = body;
          if (route === 'profile' && method === 'PATCH') sent = { ...body, version };
          if (route === 'videos' && method === 'POST') {
            sent = { ...body, url: actor === 'admin' ? 'ABCDEFGHIJK' : body.url };
          }
          if (route.endsWith('/order')) {
            const kind = route.split('/')[0];
            sent = { ids: (await editor(1, actor)).body.data[kind].map((entry) => entry.id) };
          }
          const response = await call(`communities/1/${route}`, { method, actor, body: sent });
          assert.ok(
            [200, 201].includes(response.status),
            `${actor} ${method} ${route} gave ${response.status}`
          );
          if (route === 'profile' && method === 'PATCH') {
            version = response.body.data.profile.version;
          }
        }
        const glocal = await call('communities/1/glocal', {
          method: 'PATCH',
          actor,
          body: { glocalOrder: actor === 'admin' ? 5 : 0 }
        });
        assert.equal(glocal.status, actor === 'admin' ? 200 : 403);
      }
      // The head of X cannot touch Y, and the other way round.
      for (const [method, route, body] of [
        ['GET', 'profile'],
        ['PATCH', 'profile', { version: 0, tagline: { th: 'x' } }],
        ['POST', 'timeline', { periodLabel: '1', title: { th: 'ก' } }]
      ]) {
        const response = await call(`communities/2/${route}`, { method, actor: 'headX', body });
        assert.equal(response.status, 403, `head of X on Y: ${method} ${route}`);
      }
      assert.equal(
        (await rows('SELECT * FROM community_profiles WHERE community_id = 2')).length,
        0
      );
    });

    await t.test('an archived community: heads get 409 on writes, admins may edit', async () => {
      const writes = [
        ['PATCH', 'profile', { version: 0, tagline: { th: 'x' } }],
        ['POST', 'timeline', { periodLabel: '1', title: { th: 'ก' } }],
        ['PUT', 'timeline/order', { ids: [] }],
        ['POST', 'videos', { url: KEY, title: { th: 'ก' } }],
        ['PUT', 'videos/order', { ids: [] }],
        ['POST', 'links', { kind: 'website', value: 'https://example.com' }],
        ['PUT', 'links/order', { ids: [] }]
      ];
      const before = await counts();
      for (const [method, route, body] of writes) {
        const response = await call(`communities/3/${route}`, {
          method,
          actor: 'archivedHead',
          body
        });
        assert.equal(response.status, 409, `${method} ${route}`);
        assert.equal(response.body.message, 'Community is archived');
      }
      assert.deepEqual(await counts(), before);
      assert.equal((await editor(3, 'archivedHead')).status, 200);
      assert.equal((await editor(3, 'headX')).status, 403);
      const adminEdit = await call('communities/3/profile', {
        method: 'PATCH',
        actor: 'admin',
        body: { version: 0, tagline: { th: 'เก็บถาวร' } }
      });
      assert.equal(adminEdit.status, 200);
      assert.equal(adminEdit.body.data.profile.tagline.th, 'เก็บถาวร');
      const adminItem = await call('communities/3/timeline', {
        method: 'POST',
        actor: 'admin',
        body: { periodLabel: '1', title: { th: 'ก' } }
      });
      assert.equal(adminItem.status, 201);
    });

    await t.test('rejects a stale profile version', async () => {
      // Two editors load the page of community 2 at version 0.
      const loaded = (await editor(2, 'headY')).body.data.profile.version;
      assert.equal(loaded, 0);
      const first = await call('communities/2/profile', {
        method: 'PATCH',
        actor: 'headY',
        body: { version: loaded, tagline: { th: 'คนแรก' }, registrationOpen: true }
      });
      assert.equal(first.status, 200);
      const saved = first.body.data.profile;
      assert.equal(saved.version, 2);
      assert.equal(saved.registrationOpen, true);
      const [{ updated_by: updatedBy }] = await rows(
        'SELECT updated_by FROM community_profiles WHERE community_id = 2'
      );
      assert.equal(updatedBy, 2);

      const before = await rows('SELECT * FROM community_profiles WHERE community_id = 2');
      const second = await call('communities/2/profile', {
        method: 'PATCH',
        actor: 'admin',
        body: { version: loaded, tagline: { th: 'คนที่สอง' } }
      });
      assert.equal(second.status, 409);
      assert.equal(second.body.message, STALE);
      assert.deepEqual(
        await rows('SELECT * FROM community_profiles WHERE community_id = 2'),
        before
      );
      assert.equal((await editor(2)).body.data.profile.tagline.th, 'คนแรก');

      const retry = await call('communities/2/profile', {
        method: 'PATCH',
        actor: 'admin',
        body: { version: saved.version, tagline: { en: 'Second' }, story: { th: null } }
      });
      assert.equal(retry.status, 200);
      assert.deepEqual(retry.body.data.profile.tagline, { th: 'คนแรก', en: 'Second' });
      assert.equal(retry.body.data.profile.version, 3);
    });

    await t.test('a timeline item added first does not stale the first profile save', async () => {
      await pool.query(
        "INSERT INTO communities (id, slug, name_th, name_en) VALUES (4, 'delta', 'เดลต้า', 'Delta')"
      );
      assert.equal((await editor(4)).body.data.profile.version, 0);
      const added = await call('communities/4/timeline', {
        method: 'POST',
        actor: 'admin',
        body: { periodLabel: '2024', title: { th: 'เริ่ม', en: ' Start ' } }
      });
      assert.equal(added.status, 201);
      assert.deepEqual(added.body.data.title, { th: 'เริ่ม', en: 'Start' });
      assert.equal(
        (await rows('SELECT version FROM community_profiles WHERE community_id = 4'))[0].version,
        1
      );
      assert.equal((await editor(4)).body.data.profile.version, 0);
      const saved = await call('communities/4/profile', {
        method: 'PATCH',
        actor: 'admin',
        body: { version: 0, schedule: { th: 'ทุกเสาร์' } }
      });
      assert.equal(saved.status, 200);
      assert.equal(saved.body.data.profile.version, 2);
      const stale = await call('communities/4/profile', {
        method: 'PATCH',
        actor: 'admin',
        body: { version: 0, schedule: { th: 'อีกครั้ง' } }
      });
      assert.equal(stale.status, 409);
    });

    await t.test('two first saves at once: one wins, the other is a 409', async () => {
      await pool.query(
        "INSERT INTO communities (id, slug, name_th, name_en) VALUES (5, 'epsilon', 'เอปซิลอน', 'Epsilon')"
      );
      const results = await Promise.all(
        ['admin', 'admin', 'admin'].map((actor, index) =>
          call('communities/5/profile', {
            method: 'PATCH',
            actor,
            body: { version: 0, tagline: { th: `ผู้เขียน ${index}` } }
          })
        )
      );
      assert.deepEqual(results.map((result) => result.status).sort(), [200, 409, 409]);
      assert.equal(
        (await rows('SELECT version FROM community_profiles WHERE community_id = 5'))[0].version,
        2
      );
    });

    await t.test('parallel timeline writes get distinct positions', async () => {
      await pool.query(
        "INSERT INTO communities (id, slug, name_th, name_en) VALUES (6, 'zeta', 'ซีตา', 'Zeta')"
      );
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          call('communities/6/timeline', {
            method: 'POST',
            actor: 'admin',
            body: { periodLabel: String(2000 + index), title: { th: `รายการ ${index}` } }
          })
        )
      );
      assert.deepEqual(
        results.map((result) => result.status),
        Array(8).fill(201)
      );
      const positions = (
        await rows(
          'SELECT display_position FROM community_timeline_items WHERE community_id = 6 ORDER BY display_position'
        )
      ).map((row) => row.display_position);
      assert.deepEqual(positions, [1, 2, 3, 4, 5, 6, 7, 8]);
    });

    await t.test('normalizes YouTube URLs', async () => {
      await pool.query(
        "INSERT INTO communities (id, slug, name_th, name_en) VALUES (11, 'lambda', 'แลมบ์ดา', 'Lambda')"
      );
      const post = (url, communityId = 11) =>
        call(`communities/${communityId}/videos`, {
          method: 'POST',
          actor: 'admin',
          body: { url, title: { th: 'วิดีโอ', en: 'Video' } }
        });
      const videosOf11 = async () =>
        (await rows('SELECT COUNT(*) AS n FROM community_videos WHERE community_id = 11'))[0].n;
      const first = await post(`https://youtu.be/${KEY}`);
      assert.equal(first.status, 201);
      assert.equal(first.body.data.key, KEY);
      assert.equal(first.body.data.provider, 'youtube');
      assert.equal(first.body.data.thumbnail, null);
      // The other three forms are the same video: the same key, so a conflict, not a second row.
      for (const url of [
        `https://www.youtube.com/watch?v=${KEY}&t=1`,
        `https://www.youtube.com/shorts/${KEY}`,
        `https://www.youtube.com/embed/${KEY}`,
        KEY
      ]) {
        const duplicate = await post(url);
        assert.equal(duplicate.status, 409, url);
        assert.equal(duplicate.body.message, 'This video is already on the page');
      }
      assert.equal(await videosOf11(), 1);
      // Each form stores that same key in a community that has no such video yet.
      let communityId = 100;
      for (const url of [
        `https://www.youtube.com/watch?v=${KEY}&t=1`,
        `https://www.youtube.com/shorts/${KEY}`,
        `https://www.youtube.com/embed/${KEY}`,
        KEY
      ]) {
        communityId += 1;
        await pool.execute(
          'INSERT INTO communities (id, slug, name_th, name_en) VALUES (?, ?, ?, ?)',
          [communityId, `video-${communityId}`, 'ก', 'A']
        );
        const stored = await call(`communities/${communityId}/videos`, {
          method: 'POST',
          actor: 'admin',
          body: { url, title: { th: 'วิดีโอ' } }
        });
        assert.equal(stored.status, 201, url);
        assert.equal(stored.body.data.key, KEY, url);
      }
      for (const url of [
        'https://vimeo.com/1',
        `https://evil.example/watch?v=${KEY}`,
        'nonsense'
      ]) {
        const rejected = await post(url);
        assert.equal(rejected.status, 400, url);
      }
      assert.equal(await videosOf11(), 1);
      const patched = await call(`communities/11/videos/${first.body.data.id}`, {
        method: 'PATCH',
        actor: 'admin',
        body: { url: 'https://www.youtube.com/embed/abcdefghijk', title: { en: 'Renamed' } }
      });
      assert.equal(patched.status, 200);
      assert.equal(patched.body.data.key, 'abcdefghijk');
      assert.deepEqual(patched.body.data.title, { th: 'วิดีโอ', en: 'Renamed' });
    });

    await t.test('reorder must list every item exactly once', async () => {
      await pool.query(
        "INSERT INTO communities (id, slug, name_th, name_en) VALUES (7, 'eta', 'อีตา', 'Eta')"
      );
      const makers = {
        timeline: (index) => ({ periodLabel: String(index), title: { th: `ข้อ ${index}` } }),
        videos: (index) => ({
          url: `video${String(index).padStart(6, '0')}`,
          title: { th: `ว ${index}` }
        }),
        links: (index) => ({ kind: 'website', value: `https://example.com/${index}` })
      };
      for (const [resource, make] of Object.entries(makers)) {
        const ids = [];
        for (const index of [1, 2, 3]) {
          const created = await call(`communities/7/${resource}`, {
            method: 'POST',
            actor: 'admin',
            body: make(index)
          });
          assert.equal(created.status, 201, `${resource} ${index}`);
          ids.push(created.body.data.id);
        }
        const positionsOf = async () =>
          (await call('communities/7/profile', { actor: 'admin' })).body.data[resource].map(
            (entry) => entry.id
          );
        assert.deepEqual(await positionsOf(), ids);
        const order = (list) =>
          call(`communities/7/${resource}/order`, {
            method: 'PUT',
            actor: 'admin',
            body: { ids: list }
          });
        for (const bad of [
          ids.slice(1),
          [...ids, 999999],
          [ids[0], ids[0], ids[1]],
          [ids[0], ids[1], 999999],
          []
        ]) {
          assert.equal((await order(bad)).status, 409, `${resource} ${JSON.stringify(bad)}`);
          assert.deepEqual(await positionsOf(), ids, 'a rejected order changed the positions');
        }
        const reversed = [...ids].reverse();
        const done = await order(reversed);
        assert.equal(done.status, 200);
        assert.deepEqual(
          done.body.data.map((entry) => entry.id),
          reversed
        );
        assert.deepEqual(await positionsOf(), reversed);
        // Another community's ids never match.
        assert.equal(
          (
            await call(`communities/1/${resource}/order`, {
              method: 'PUT',
              actor: 'admin',
              body: { ids: reversed }
            })
          ).status,
          409
        );
      }
    });

    await t.test('links: web kinds require https, phone and email default private', async () => {
      await pool.query(
        "INSERT INTO communities (id, slug, name_th, name_en) VALUES (8, 'theta', 'ธีตา', 'Theta')"
      );
      const post = (body) => call('communities/8/links', { method: 'POST', actor: 'admin', body });
      const before = (await counts()).links;
      for (const bad of [
        { kind: 'website', value: 'http://example.com' },
        { kind: 'facebook', value: 'https://user:pw@facebook.com/x' },
        { kind: 'instagram', value: 'instagram.com/x' },
        { kind: 'learn_more', value: 'javascript:alert(1)' },
        { kind: 'other', value: 'ftp://example.com' },
        { kind: 'phone', value: 'call me maybe' },
        { kind: 'email', value: 'someone' },
        { kind: 'line', value: 'not valid' },
        { kind: 'twitter', value: 'https://example.com' }
      ]) {
        assert.equal((await post(bad)).status, 400, JSON.stringify(bad));
      }
      assert.equal((await counts()).links, before);
      const phone = await post({ kind: 'phone', value: '+66 81 234 5678', label: { th: 'โทร' } });
      const email = await post({ kind: 'email', value: 'info@example.com' });
      const site = await post({
        kind: 'website',
        value: 'https://example.com',
        label: { en: 'Site' }
      });
      const shared = await post({ kind: 'phone', value: '02 123 4567', isPublic: true });
      const line = await post({ kind: 'line', value: '@netzero' });
      assert.deepEqual(
        [phone, email, site, shared, line].map((r) => r.status),
        [201, 201, 201, 201, 201]
      );
      assert.deepEqual(
        [phone, email, site, shared, line].map((r) => r.body.data.isPublic),
        [false, false, true, true, true]
      );
      assert.deepEqual(site.body.data.label, { th: null, en: 'Site' });
      const stored = await rows(
        'SELECT kind, is_public FROM community_links WHERE community_id = 8 ORDER BY id'
      );
      assert.deepEqual(
        stored.map((row) => row.is_public),
        [0, 0, 1, 1, 1]
      );
      // The editor sees the private ones too.
      assert.equal((await editor(8)).body.data.links.length, 5);
      // An update is checked against the stored value.
      const mismatch = await call(`communities/8/links/${site.body.data.id}`, {
        method: 'PATCH',
        actor: 'admin',
        body: { kind: 'phone' }
      });
      assert.equal(mismatch.status, 400);
      const insecure = await call(`communities/8/links/${site.body.data.id}`, {
        method: 'PATCH',
        actor: 'admin',
        body: { value: 'http://example.com' }
      });
      assert.equal(insecure.status, 400);
      const moved = await call(`communities/8/links/${site.body.data.id}`, {
        method: 'PATCH',
        actor: 'admin',
        body: { kind: 'other', value: 'Ask at the hall', isPublic: false }
      });
      assert.equal(moved.status, 200);
      assert.equal(moved.body.data.kind, 'other');
      assert.equal(moved.body.data.isPublic, false);
      const missing = await call('communities/8/links/999999', {
        method: 'DELETE',
        actor: 'admin'
      });
      assert.equal(missing.status, 404);
    });

    await t.test(
      'publishing needs tagline, story and cover; only admins change Glocal settings',
      async () => {
        await pool.query(
          "INSERT INTO communities (id, slug, name_th, name_en) VALUES (9, 'iota', 'ไอโอตา', 'Iota')"
        );
        await pool.query(
          "INSERT INTO community_members (community_id, user_id, role) VALUES (9, 1, 'head')"
        );
        const settings = (body, actor = 'admin') =>
          call('communities/9/glocal', { method: 'PATCH', actor, body });
        const message = 'A published page needs a tagline, a story and a cover';

        const bare = await settings({ glocalStatus: 'published' });
        assert.equal(bare.status, 409);
        assert.equal(bare.body.message, message);
        const edit = (body) =>
          call('communities/9/profile', { method: 'PATCH', actor: 'headX', body });
        let version = (await editor(9)).body.data.profile.version;
        const tagged = await edit({ version, tagline: { en: 'Tag' } });
        assert.equal(tagged.status, 200);
        assert.equal((await settings({ glocalStatus: 'published' })).status, 409);
        const told = await edit({
          version: tagged.body.data.profile.version,
          story: { th: 'เรื่องราว' }
        });
        assert.equal(told.status, 200);
        const noCover = await settings({ glocalStatus: 'published' });
        assert.equal(noCover.status, 409);
        assert.equal(noCover.body.message, message);
        // A gallery image is not a cover.
        await insertImage(9, 'gallery');
        assert.equal((await settings({ glocalStatus: 'published' })).status, 409);
        await insertImage(9, 'cover');

        const [beforeHead] = await rows('SELECT * FROM community_profiles WHERE community_id = 9');
        for (const actor of ['headX', 'member', 'outsider']) {
          assert.equal(
            (await settings({ glocalStatus: 'published', isFeatured: true }, actor)).status,
            403
          );
        }
        assert.deepEqual(
          (await rows('SELECT * FROM community_profiles WHERE community_id = 9'))[0],
          beforeHead
        );

        const published = await settings({
          glocalStatus: 'published',
          isFeatured: true,
          glocalOrder: 3
        });
        assert.equal(published.status, 200);
        assert.equal(published.body.data.profile.glocalStatus, 'published');
        assert.equal(published.body.data.profile.isFeatured, true);
        assert.equal(published.body.data.profile.glocalOrder, 3);
        assert.ok(published.body.data.profile.publishedAt);
        const [row] = await rows(
          'SELECT published_by, version FROM community_profiles WHERE community_id = 9'
        );
        assert.equal(row.published_by, 4);
        // Glocal settings are not content edits: they leave the version alone.
        assert.equal(row.version, told.body.data.profile.version);
        version = published.body.data.profile.version;

        const unpublished = await settings({ glocalStatus: 'draft' });
        assert.equal(unpublished.body.data.profile.glocalStatus, 'draft');
        assert.equal(unpublished.body.data.profile.publishedAt, null);
        // Order alone on a community with no profile row yet creates the row.
        const bareOrder = await call('communities/2/glocal', {
          method: 'PATCH',
          actor: 'admin',
          body: { glocalOrder: 9 }
        });
        assert.equal(bareOrder.status, 200);
        assert.equal(bareOrder.body.data.profile.glocalOrder, 9);
        assert.equal(
          (
            await call('communities/99/glocal', {
              method: 'PATCH',
              actor: 'admin',
              body: { isFeatured: true }
            })
          ).status,
          404
        );
      }
    );

    await t.test(
      'images: every role but person is listed; deleting an item retires its image',
      async () => {
        await pool.query(
          "INSERT INTO communities (id, slug, name_th, name_en) VALUES (10, 'kappa', 'แคปปา', 'Kappa')"
        );
        const created = await call('communities/10/timeline', {
          method: 'POST',
          actor: 'admin',
          body: { periodLabel: '2024', title: { th: 'มีรูป' } }
        });
        const itemId = created.body.data.id;
        const timelineImage = await insertImage(10, 'timeline');
        const personImage = await insertImage(10, 'person');
        const gallery = await insertImage(10, 'gallery');
        const coverImage = await insertImage(10, 'cover');
        await pool.execute('UPDATE community_timeline_items SET image_id = ? WHERE id = ?', [
          timelineImage,
          itemId
        ]);
        const video = await call('communities/10/videos', {
          method: 'POST',
          actor: 'admin',
          body: { url: KEY, title: { th: 'ว' } }
        });
        const thumbnail = await insertImage(10, 'video_thumbnail');
        await pool.execute('UPDATE community_videos SET thumbnail_image_id = ? WHERE id = ?', [
          thumbnail,
          video.body.data.id
        ]);

        const { data } = (await editor(10)).body;
        assert.deepEqual(
          data.images.map((image) => image.id).sort((a, b) => a - b),
          [timelineImage, gallery, coverImage, thumbnail].sort((a, b) => a - b)
        );
        assert.ok(!data.images.some((image) => image.id === personImage));
        const timelineEntry = data.timeline[0];
        assert.equal(timelineEntry.image.id, timelineImage);
        assert.match(
          timelineEntry.image.url,
          new RegExp(`/communities/10/images/${timelineImage}\\?v=1$`)
        );
        assert.deepEqual(Object.keys(timelineEntry.image).sort(), [
          'alt',
          'height',
          'id',
          'url',
          'version',
          'width'
        ]);
        assert.equal(data.videos[0].thumbnail.id, thumbnail);

        assert.equal(
          (await call(`communities/10/timeline/${itemId}`, { method: 'DELETE', actor: 'admin' }))
            .status,
          200
        );
        assert.deepEqual(
          await rows('SELECT id FROM community_images WHERE id = ?', [timelineImage]),
          []
        );
        const retired = await rows(
          "SELECT resource, resource_id FROM image_retirements WHERE relative_path LIKE 'communities/10/timeline/%'"
        );
        assert.deepEqual(
          retired.map((r) => [r.resource, r.resource_id]),
          [['community', 10]]
        );
        assert.equal(
          (
            await call(`communities/10/videos/${video.body.data.id}`, {
              method: 'DELETE',
              actor: 'admin'
            })
          ).status,
          200
        );
        assert.deepEqual(
          await rows('SELECT id FROM community_images WHERE id = ?', [thumbnail]),
          []
        );
        // The cover and the gallery are untouched, and so is the person photo.
        assert.equal(
          (await rows('SELECT id FROM community_images WHERE community_id = 10')).length,
          3
        );
      }
    );

    await t.test('a published page keeps its tagline and story', async () => {
      await pool.query(
        "INSERT INTO communities (id, slug, name_th, name_en) VALUES (12, 'mu', 'มิว', 'Mu')"
      );
      await insertImage(12, 'cover');
      const first = await call('communities/12/profile', {
        method: 'PATCH',
        actor: 'admin',
        body: { version: 0, tagline: { th: 'สโลแกน' }, story: { en: 'Story' } }
      });
      assert.equal(first.status, 200);
      const published = await call('communities/12/glocal', {
        method: 'PATCH',
        actor: 'admin',
        body: { glocalStatus: 'published' }
      });
      assert.equal(published.status, 200);
      let version = published.body.data.profile.version;
      const [stored] = await rows('SELECT * FROM community_profiles WHERE community_id = 12');
      for (const tagline of [{ th: null }, { th: ' ' }, null]) {
        const refused = await call('communities/12/profile', {
          method: 'PATCH',
          actor: 'admin',
          body: { version, tagline }
        });
        assert.equal(refused.status, 409);
        assert.equal(refused.body.message, 'A published page needs a tagline, a story and a cover');
      }
      const noStory = await call('communities/12/profile', {
        method: 'PATCH',
        actor: 'admin',
        body: { version, story: { en: null } }
      });
      assert.equal(noStory.status, 409);
      assert.deepEqual(
        (await rows('SELECT * FROM community_profiles WHERE community_id = 12'))[0],
        stored,
        'a refused save changed the row'
      );
      const moved = await call('communities/12/profile', {
        method: 'PATCH',
        actor: 'admin',
        body: { version, tagline: { th: null, en: 'Tag' }, schedule: { th: 'ทุกเสาร์' } }
      });
      assert.equal(moved.status, 200);
      version = moved.body.data.profile.version;
      await call('communities/12/glocal', {
        method: 'PATCH',
        actor: 'admin',
        body: { glocalStatus: 'draft' }
      });
      const drafted = await call('communities/12/profile', {
        method: 'PATCH',
        actor: 'admin',
        body: { version, story: { en: null } }
      });
      assert.equal(drafted.status, 200);
    });

    await t.test('changing a link to phone or email makes it private', async () => {
      await pool.query(
        "INSERT INTO communities (id, slug, name_th, name_en) VALUES (13, 'nu', 'นิว', 'Nu')"
      );
      const created = await call('communities/13/links', {
        method: 'POST',
        actor: 'admin',
        body: { kind: 'other', value: '081 234 5678' }
      });
      assert.equal(created.body.data.isPublic, true);
      const phone = await call(`communities/13/links/${created.body.data.id}`, {
        method: 'PATCH',
        actor: 'admin',
        body: { kind: 'phone' }
      });
      assert.equal(phone.status, 200);
      assert.equal(phone.body.data.isPublic, false);
      const shared = await call(`communities/13/links/${created.body.data.id}`, {
        method: 'PATCH',
        actor: 'admin',
        body: { kind: 'email', value: 'a@example.com', isPublic: true }
      });
      assert.equal(shared.body.data.isPublic, true);
      const control = await call('communities/13/links', {
        method: 'POST',
        actor: 'admin',
        body: { kind: 'other', value: 'java\tscript:alert(1)' }
      });
      assert.equal(control.status, 400);
    });

    await t.test('deleting an item never removes an image of another role', async () => {
      await pool.query(
        "INSERT INTO communities (id, slug, name_th, name_en) VALUES (14, 'xi', 'ไซ', 'Xi')"
      );
      const item = await call('communities/14/timeline', {
        method: 'POST',
        actor: 'admin',
        body: { periodLabel: '1', title: { th: 'ก' } }
      });
      const cover = await insertImage(14, 'cover');
      await pool.execute('UPDATE community_timeline_items SET image_id = ? WHERE id = ?', [
        cover,
        item.body.data.id
      ]);
      const deleted = await call(`communities/14/timeline/${item.body.data.id}`, {
        method: 'DELETE',
        actor: 'admin'
      });
      assert.equal(deleted.status, 200);
      assert.equal((await rows('SELECT id FROM community_images WHERE id = ?', [cover])).length, 1);
      assert.deepEqual(
        await rows("SELECT id FROM image_retirements WHERE relative_path LIKE 'communities/14/%'"),
        []
      );
    });

    await t.test('the member routes still answer beside the profile routes', async () => {
      const members = await call('communities/1/members', { actor: 'headX' });
      assert.equal(members.status, 200);
      const bySlug = await call('communities/alpha');
      assert.equal(bySlug.status, 200);
    });
  }
);
