const assert = require('node:assert/strict');
const { mkdir, mkdtemp, readdir } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  createHttpFixture
} = require('../support/isolatedMysql.cjs');

const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;
const ACCOUNTS = 150;
const MAX_REQUEST_BYTES = 65536;

// One database, one upload folder and the real routes serve two suites:
//   1. the shared image parity table: every case below runs for a product thumbnail and gallery,
//      a community cover and gallery, a timeline image, a video thumbnail and a member photo;
//   2. the community image rules: the 60-image gallery, ownership, visibility and ordering.
// Admin accounts 100.. are handed out one per case, so the 12-a-minute upload quota of one case
// never reaches another. Account 1 owns the products; account 90 is an inactive account.
test(
  'isolated MySQL runs the image parity table and the community image rules',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 240000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://fixture.example.test/netzero-api';
    process.env.IMAGE_RETIREMENT_ENABLED = 'true';
    process.env.PRODUCT_UPLOAD_MAX_BYTES = String(MAX_REQUEST_BYTES);
    const scratch = await mkdtemp('/tmp/netzero-images-');
    process.env.UPLOAD_DIR = path.join(scratch, 'uploads');
    await mkdir(process.env.UPLOAD_DIR);
    const uploadRoot = process.env.UPLOAD_DIR;
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);

    // A pool whose connections can be told to fail the next image write, or to lose the
    // acknowledgement of the next commit that carried one (the commit itself goes through).
    const fault = { failNextWrite: false, loseNextAck: false };
    const IMAGE_WRITE = /(INSERT INTO|UPDATE)\s+(product_images|community_images)\b/i;
    const carriedWrite = new WeakSet();
    const faultyPool = {
      async getConnection() {
        const connection = await pool.getConnection();
        return new Proxy(connection, {
          get(target, name) {
            if (name === 'execute') {
              return async (sql, values) => {
                if (IMAGE_WRITE.test(sql)) {
                  if (fault.failNextWrite) {
                    fault.failNextWrite = false;
                    throw new Error('injected image write failure');
                  }
                  if (fault.loseNextAck) {
                    fault.loseNextAck = false;
                    carriedWrite.add(target);
                  }
                }
                return target.execute(sql, values);
              };
            }
            if (name === 'commit') {
              return async () => {
                await target.commit();
                if (carriedWrite.delete(target)) throw new Error('commit acknowledgement lost');
              };
            }
            const member = target[name];
            return typeof member === 'function' ? member.bind(target) : member;
          }
        });
      },
      execute: (...args) => pool.execute(...args),
      query: (...args) => pool.query(...args)
    };
    const { createTransactionRunner, createReadRunner } = fromMain('src/config/withTransaction');
    const database = fromMain('src/config/database');
    database.pool = pool;
    database.withTransaction = createTransactionRunner(faultyPool);
    database.withDatabaseRead = createReadRunner(faultyPool);
    const config = fromMain('src/config/env');

    const accountValues = Array.from(
      { length: ACCOUNTS },
      (_, index) => `(${100 + index}, 'admin${index}@example.test', 'x', 'Ad', 'Min', 'admin', 1)`
    );
    await pool.query(
      'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
        "(1, 'owner@example.test', 'x', 'Own', 'Er', 'seller', 1)," +
        "(90, 'gone@example.test', 'x', 'Gone', 'Away', 'user', 0)," +
        "(91, 'head@example.test', 'x', 'Head', 'One', 'seller', 1)," +
        accountValues.join(',')
    );
    const actors = { owner: { userId: 1, role: 'seller' }, head: { userId: 91, role: 'seller' } };
    for (let index = 0; index < ACCOUNTS; index += 1) {
      actors[`admin${index}`] = { userId: 100 + index, role: 'admin' };
    }
    const request = await createHttpFixture(t, scratch, {
      actors,
      mounts: [
        ['products', 'product'],
        ['communities', 'communityProfile'],
        ['communities', 'community']
      ]
    });
    let accountCounter = 0;
    const freshActor = () => {
      accountCounter += 1;
      assert.ok(accountCounter < ACCOUNTS, 'Out of fixture accounts');
      return `admin${accountCounter}`;
    };

    const sharp = fromMain('node_modules/sharp');
    let colorCounter = 0;
    const image = async (type = 'png') => {
      colorCounter += 1;
      const channel = (colorCounter * 37) % 256;
      const create = { width: 8, height: 6, channels: 3, background: { r: channel, g: 90, b: 40 } };
      return sharp({ create })[type === 'jpeg' ? 'jpeg' : 'png']().toBuffer();
    };
    const oversizedPixels = await sharp({
      create: { width: 7000, height: 6000, channels: 3, background: '#fff' }
    })
      .gif()
      .toBuffer();
    assert.ok(oversizedPixels.length < MAX_REQUEST_BYTES - 1024);

    const png = (buffer, name = 'a.png') => ({ buffer, type: 'image/png', name });
    const formOf = (field, parts) => {
      const form = new FormData();
      for (const part of parts)
        form.append(field, new Blob([part.buffer], { type: part.type }), part.name);
      return form;
    };
    const json = async (response) => {
      const text = await response.text();
      return text ? JSON.parse(text) : {};
    };
    const rows = async (sql, values = []) => (await pool.execute(sql, values))[0];
    const routeOf = (url) => url.slice(url.indexOf('/api/v1/') + '/api/v1/'.length);

    async function uploadedFiles() {
      const entries = await readdir(uploadRoot, { recursive: true, withFileTypes: true });
      return entries
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(uploadRoot, path.join(entry.parentPath, entry.name)))
        .filter((name) => !name.startsWith('staging' + path.sep))
        .sort();
    }
    async function stagedFiles() {
      try {
        return await readdir(path.join(uploadRoot, 'staging'));
      } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
      }
    }
    async function settleStaging() {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        if ((await stagedFiles()).length === 0) return [];
        await delay(50);
      }
      return stagedFiles();
    }

    // ---- Fresh parents ----
    let counter = 0;
    const next = () => (counter += 1);
    const newCommunity = async (status = 'active') =>
      (
        await pool.execute(
          'INSERT INTO communities (slug, name_th, name_en, type, status) VALUES (?, ?, ?, ?, ?)',
          [`fixture-${next()}`, 'ชุมชน', 'Fixture', 'community', status]
        )
      )[0].insertId;
    const newProduct = async () =>
      (
        await pool.execute(
          'INSERT INTO products (title, description, price, category, type, user_id, ' +
            "stock_quantity, unassigned_stock_quantity) VALUES ('Fixture', '', 10, 'fixture', 'market', 1, 1, 1)"
        )
      )[0].insertId;
    const newItem = async (communityId) =>
      (
        await pool.execute(
          'INSERT INTO community_timeline_items (community_id, period_label, title_th, display_position) ' +
            "VALUES (?, '2024', 'เหตุการณ์', 1)",
          [communityId]
        )
      )[0].insertId;
    const newVideo = async (communityId) =>
      (
        await pool.execute(
          'INSERT INTO community_videos (community_id, provider, video_key, title_th, display_position) ' +
            "VALUES (?, 'youtube', ?, 'วิดีโอ', 1)",
          [communityId, String(next()).padStart(11, 'k')]
        )
      )[0].insertId;
    const newMember = async (communityId, { shown = 1, userId = null } = {}) =>
      (
        await pool.execute(
          'INSERT INTO community_members (community_id, user_id, role, display_name_th, show_on_glocal) ' +
            "VALUES (?, ?, 'member', 'สมาชิก', ?)",
          [communityId, userId, shown]
        )
      )[0].insertId;
    const communityRows = (role) => async (ctx) =>
      rows('SELECT relative_path FROM community_images WHERE community_id = ? AND role = ?', [
        ctx.communityId,
        role
      ]);

    // ---- The resources of the parity table ----
    const resources = [
      {
        label: 'product thumbnail',
        field: 'thumbnail',
        method: 'POST',
        retirement: 'product',
        replaceable: true,
        switchOf: () => config.productImages,
        async fresh() {
          const productId = await newProduct();
          return {
            productId,
            route: `products/${productId}/upload/thumbnail`,
            missing: `products/${productId}/thumbnail`,
            prefix: `products/thumbnail/${productId}/`,
            ownerId: productId
          };
        },
        stored: async (ctx) =>
          rows('SELECT relative_path FROM product_images WHERE product_id = ?', [ctx.productId]),
        urlOf: (body) => body.data.url,
        remove: (ctx) => request(`products/${ctx.productId}`, { method: 'DELETE', actor: 'owner' })
      },
      {
        label: 'product gallery',
        field: 'images',
        method: 'POST',
        retirement: 'product',
        multiple: true,
        switchOf: () => config.productImages,
        async fresh() {
          const productId = await newProduct();
          return {
            productId,
            route: `products/${productId}/upload/images`,
            missing: `products/${productId}/images/99`,
            prefix: `products/images/${productId}/`,
            ownerId: productId
          };
        },
        stored: async (ctx) =>
          rows('SELECT relative_path FROM product_images WHERE product_id = ?', [ctx.productId]),
        urlOf: (body) => body.data.files[0].url,
        remove: (ctx) => request(`products/${ctx.productId}`, { method: 'DELETE', actor: 'owner' })
      },
      {
        label: 'community cover',
        field: 'cover',
        method: 'POST',
        retirement: 'community',
        replaceable: true,
        switchOf: () => config.communityImages,
        async fresh() {
          const communityId = await newCommunity();
          return {
            communityId,
            route: `communities/${communityId}/images/cover`,
            missing: `communities/${communityId}/images/999999`,
            prefix: `communities/${communityId}/cover/`
          };
        },
        stored: communityRows('cover'),
        urlOf: (body) => body.data.url
      },
      {
        label: 'community gallery',
        field: 'images',
        method: 'POST',
        retirement: 'community',
        multiple: true,
        switchOf: () => config.communityImages,
        async fresh() {
          const communityId = await newCommunity();
          return {
            communityId,
            route: `communities/${communityId}/images/gallery`,
            missing: `communities/${communityId}/images/999999`,
            prefix: `communities/${communityId}/gallery/`
          };
        },
        stored: communityRows('gallery'),
        urlOf: (body) => body.data.files[0].url,
        remove: (ctx, body) =>
          request(`communities/${ctx.communityId}/images/${body.data.files[0].id}`, {
            method: 'DELETE',
            actor: 'admin0'
          })
      },
      {
        label: 'community timeline image',
        field: 'image',
        method: 'PUT',
        retirement: 'community',
        replaceable: true,
        switchOf: () => config.communityImages,
        async fresh() {
          const communityId = await newCommunity();
          const itemId = await newItem(communityId);
          return {
            communityId,
            route: `communities/${communityId}/timeline/${itemId}/image`,
            missing: `communities/${communityId}/images/999999`,
            prefix: `communities/${communityId}/timeline/`
          };
        },
        stored: communityRows('timeline'),
        urlOf: (body) => body.data.url,
        remove: (ctx) => request(ctx.route, { method: 'DELETE', actor: 'admin0' })
      },
      {
        label: 'community video thumbnail',
        field: 'thumbnail',
        method: 'PUT',
        retirement: 'community',
        replaceable: true,
        switchOf: () => config.communityImages,
        async fresh() {
          const communityId = await newCommunity();
          const videoId = await newVideo(communityId);
          return {
            communityId,
            route: `communities/${communityId}/videos/${videoId}/thumbnail`,
            missing: `communities/${communityId}/images/999999`,
            prefix: `communities/${communityId}/video_thumbnail/`
          };
        },
        stored: communityRows('video_thumbnail'),
        urlOf: (body) => body.data.url,
        remove: (ctx) => request(ctx.route, { method: 'DELETE', actor: 'admin0' })
      },
      {
        label: 'member photo',
        field: 'photo',
        method: 'PUT',
        retirement: 'community',
        replaceable: true,
        switchOf: () => config.communityImages,
        async fresh() {
          const communityId = await newCommunity();
          const memberId = await newMember(communityId);
          return {
            communityId,
            route: `communities/${communityId}/members/${memberId}/photo`,
            missing: `communities/${communityId}/images/999999`,
            prefix: `communities/${communityId}/person/`
          };
        },
        stored: communityRows('person'),
        urlOf: (body) => body.data.url,
        remove: (ctx) => request(ctx.route, { method: 'DELETE', actor: 'admin0' })
      }
    ];

    const upload = (resource, ctx, actor, parts) =>
      request(ctx.route, {
        method: resource.method,
        actor,
        rawBody: formOf(resource.field, parts)
      });
    const snapshot = async (resource, ctx) => ({
      stored: (await resource.stored(ctx)).map((row) => row.relative_path).sort(),
      files: (await uploadedFiles()).filter((name) => name.startsWith(ctx.prefix))
    });
    async function assertUnchanged(resource, ctx, before) {
      assert.deepEqual(await snapshot(resource, ctx), before);
      assert.deepEqual(await settleStaging(), []);
    }
    const retirements = async (resource, relativePath) =>
      rows('SELECT resource FROM image_retirements WHERE relative_path = ?', [relativePath]).then(
        (found) => found.filter((row) => row.resource === resource.retirement).length
      );

    for (const resource of resources) {
      await t.test(`parity: ${resource.label}`, async (group) => {
        const sample = await image();

        await group.test('wrong type is a 400 and stores nothing', async () => {
          const ctx = await resource.fresh();
          const before = await snapshot(resource, ctx);
          const response = await upload(resource, ctx, freshActor(), [
            { buffer: Buffer.from('plain text'), type: 'text/plain', name: 'a.txt' }
          ]);
          assert.equal(response.status, 400);
          await assertUnchanged(resource, ctx, before);
        });

        await group.test('bytes that are not an image are a 400 and store nothing', async () => {
          const ctx = await resource.fresh();
          const before = await snapshot(resource, ctx);
          const response = await upload(resource, ctx, freshActor(), [
            { buffer: Buffer.from('definitely not an image'), type: 'image/png', name: 'a.png' }
          ]);
          assert.equal(response.status, 400);
          await assertUnchanged(resource, ctx, before);
        });

        if (resource.multiple) {
          await group.test('one bad file rejects the whole batch', async () => {
            const ctx = await resource.fresh();
            const before = await snapshot(resource, ctx);
            const response = await upload(resource, ctx, freshActor(), [
              png(await image(), 'a.png'),
              png(await image(), 'b.png'),
              { buffer: Buffer.from('not an image'), type: 'image/png', name: 'c.png' },
              png(await image(), 'd.png')
            ]);
            assert.equal(response.status, 400);
            await assertUnchanged(resource, ctx, before);
          });
        }

        await group.test('an oversized request is a 413 and stores nothing', async () => {
          const ctx = await resource.fresh();
          const before = await snapshot(resource, ctx);
          async function* multipart() {
            yield Buffer.from(
              `--fixture-boundary\r\nContent-Disposition: form-data; name="${resource.field}"; filename="big.png"\r\nContent-Type: image/png\r\n\r\n`
            );
            for (let chunk = 0; chunk < 10; chunk += 1) yield Buffer.alloc(16384);
            yield Buffer.from('\r\n--fixture-boundary--\r\n');
          }
          const response = await request(ctx.route, {
            method: resource.method,
            actor: freshActor(),
            rawBody: multipart(),
            headers: { 'Content-Type': 'multipart/form-data; boundary=fixture-boundary' }
          });
          assert.equal(response.status, 413);
          assert.equal((await json(response)).code, 'PAYLOAD_TOO_LARGE');
          await assertUnchanged(resource, ctx, before);
        });

        await group.test('an image over the pixel limit is a 400 and stores nothing', async () => {
          const ctx = await resource.fresh();
          const before = await snapshot(resource, ctx);
          const response = await upload(resource, ctx, freshActor(), [
            { buffer: oversizedPixels, type: 'image/gif', name: 'huge.gif' }
          ]);
          assert.equal(response.status, 400);
          await assertUnchanged(resource, ctx, before);
        });

        await group.test(
          'an interrupted upload stores nothing and leaves nothing staged',
          async () => {
            const ctx = await resource.fresh();
            const before = await snapshot(resource, ctx);
            const controller = new AbortController();
            let open;
            const gate = new Promise((resolve) => {
              open = resolve;
            });
            async function* multipart() {
              yield Buffer.from(
                `--fixture-boundary\r\nContent-Disposition: form-data; name="${resource.field}"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`
              );
              yield sample.subarray(0, 40);
              await gate;
              yield sample.subarray(40);
              yield Buffer.from('\r\n--fixture-boundary--\r\n');
            }
            const pending = request(ctx.route, {
              method: resource.method,
              actor: freshActor(),
              rawBody: multipart(),
              headers: { 'Content-Type': 'multipart/form-data; boundary=fixture-boundary' },
              signal: controller.signal
            }).catch((error) => error);
            // The upload is in flight (Multer staged the first bytes) when the client leaves.
            for (
              let attempt = 0;
              attempt < 60 && (await stagedFiles()).length === 0;
              attempt += 1
            ) {
              await delay(25);
            }
            assert.equal((await stagedFiles()).length, 1);
            controller.abort();
            open();
            await pending;
            await assertUnchanged(resource, ctx, before);
          }
        );

        await group.test('a failed write after the file commit discards the file', async () => {
          const ctx = await resource.fresh();
          const before = await snapshot(resource, ctx);
          fault.failNextWrite = true;
          try {
            const response = await upload(resource, ctx, freshActor(), [png(await image())]);
            assert.equal(response.status, 500);
          } finally {
            fault.failNextWrite = false;
          }
          await assertUnchanged(resource, ctx, before);
        });

        await group.test('an unknown commit outcome keeps the file', async () => {
          const ctx = await resource.fresh();
          fault.loseNextAck = true;
          let response;
          try {
            response = await upload(resource, ctx, freshActor(), [png(await image())]);
          } finally {
            fault.loseNextAck = false;
          }
          assert.equal(response.status, 500);
          // The write did commit, so the row and its file agree; a discard would orphan the row.
          const after = await snapshot(resource, ctx);
          assert.equal(after.stored.length, 1);
          assert.deepEqual(after.files, after.stored);
          assert.deepEqual(await settleStaging(), []);
        });

        await group.test('the 13th upload of an account in a minute is a 429', async () => {
          const ctx = await resource.fresh();
          const before = await snapshot(resource, ctx);
          const actor = freshActor();
          const wrongType = [{ buffer: Buffer.from('text'), type: 'text/plain', name: 'a.txt' }];
          for (let attempt = 0; attempt < 12; attempt += 1) {
            assert.equal((await upload(resource, ctx, actor, wrongType)).status, 400);
          }
          const refused = await upload(resource, ctx, actor, [png(await image())]);
          assert.equal(refused.status, 429);
          await assertUnchanged(resource, ctx, before);
        });

        await group.test('the switch off pauses uploads with 503 and stores nothing', async () => {
          const ctx = await resource.fresh();
          const before = await snapshot(resource, ctx);
          const switches = resource.switchOf();
          switches.uploadsEnabled = false;
          try {
            const response = await upload(resource, ctx, freshActor(), [png(await image())]);
            assert.equal(response.status, 503);
          } finally {
            switches.uploadsEnabled = true;
          }
          await assertUnchanged(resource, ctx, before);
        });

        await group.test(
          'a stored image is served publicly, in ranges, with its headers',
          async () => {
            const ctx = await resource.fresh();
            const uploaded = await upload(resource, ctx, freshActor(), [png(await image())]);
            assert.equal(uploaded.status, 200);
            const url = resource.urlOf(await json(uploaded));
            assert.match(url, /\?v=\d+$/);
            const served = await request(routeOf(url));
            assert.equal(served.status, 200);
            assert.equal(served.headers.get('content-type'), 'image/png');
            assert.match(served.headers.get('cache-control'), /^public, max-age=\d+$/);
            assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
            assert.equal(served.headers.get('access-control-allow-origin'), '*');
            const whole = Buffer.from(await served.arrayBuffer());
            const ranged = await request(routeOf(url), { headers: { Range: 'bytes=0-2' } });
            assert.equal(ranged.status, 206);
            assert.deepEqual(Buffer.from(await ranged.arrayBuffer()), whole.subarray(0, 3));
            assert.equal(ranged.headers.get('content-range'), `bytes 0-2/${whole.length}`);
            const unsatisfiable = await request(routeOf(url), {
              headers: { Range: 'bytes=999999-' }
            });
            assert.equal(unsatisfiable.status, 416);
            assert.equal(unsatisfiable.headers.get('cache-control'), 'no-store');
          }
        );

        await group.test('OPTIONS answers with the image CORS headers', async () => {
          const ctx = await resource.fresh();
          const uploaded = await upload(resource, ctx, freshActor(), [png(await image())]);
          const url = resource.urlOf(await json(uploaded));
          const response = await request(routeOf(url), { method: 'OPTIONS' });
          assert.equal(response.status, 200);
          assert.equal(response.headers.get('access-control-allow-origin'), '*');
          assert.equal(response.headers.get('access-control-allow-methods'), 'GET, OPTIONS');
        });

        await group.test('a missing image is a 404 JSON that is never cached', async () => {
          const ctx = await resource.fresh();
          const response = await request(ctx.missing);
          assert.equal(response.status, 404);
          assert.equal(response.headers.get('cache-control'), 'no-store');
          assert.match(response.headers.get('content-type'), /json/);
          assert.equal((await json(response)).success, false);
        });

        if (resource.replaceable) {
          await group.test(
            'a replacement has a new URL version and retires the old file',
            async () => {
              const ctx = await resource.fresh();
              const actor = freshActor();
              const first = await upload(resource, ctx, actor, [png(await image())]);
              assert.equal(first.status, 200);
              const firstUrl = resource.urlOf(await json(first));
              const [firstRow] = await resource.stored(ctx);
              const second = await upload(resource, ctx, actor, [png(await image('jpeg'))]);
              assert.equal(second.status, 200);
              const secondUrl = resource.urlOf(await json(second));
              assert.notEqual(secondUrl, firstUrl);
              if (resource.label !== 'member photo') {
                // The row is kept, so the same address carries a higher version.
                assert.equal(secondUrl.split('?')[0], firstUrl.split('?')[0]);
                assert.ok(Number(secondUrl.split('v=')[1]) > Number(firstUrl.split('v=')[1]));
              }
              const stored = await resource.stored(ctx);
              assert.equal(stored.length, 1);
              assert.notEqual(stored[0].relative_path, firstRow.relative_path);
              assert.equal(await retirements(resource, firstRow.relative_path), 1);
              // Retired, not removed: a cached page still finds the old file until the grace ends.
              assert.ok((await uploadedFiles()).includes(firstRow.relative_path));
              const served = await request(routeOf(secondUrl));
              assert.equal(served.status, 200);
              assert.equal(served.headers.get('content-type'), 'image/jpeg');
            }
          );
        }

        if (resource.remove) {
          await group.test('deleting retires the file and the URL stops serving', async () => {
            const ctx = await resource.fresh();
            const uploaded = await upload(resource, ctx, freshActor(), [png(await image())]);
            const body = await json(uploaded);
            const url = resource.urlOf(body);
            const [row] = await resource.stored(ctx);
            const removed = await resource.remove(ctx, body);
            assert.equal(removed.status, 200);
            assert.equal(await retirements(resource, row.relative_path), 1);
            assert.ok((await uploadedFiles()).includes(row.relative_path));
            const gone = await request(routeOf(url));
            assert.equal(gone.status, 404);
            assert.equal(gone.headers.get('cache-control'), 'no-store');
          });
        }
      });
    }

    await t.test('parity: the upload budget is one per account across resources', async () => {
      const actor = freshActor();
      const wrongType = [{ buffer: Buffer.from('text'), type: 'text/plain', name: 'a.txt' }];
      const [product, cover, , , , , memberPhoto] = resources;
      const contexts = [await product.fresh(), await cover.fresh(), await memberPhoto.fresh()];
      const attempts = [product, cover, memberPhoto];
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const index = attempt % 3;
        assert.equal(
          (await upload(attempts[index], contexts[index], actor, wrongType)).status,
          400
        );
      }
      assert.equal((await upload(memberPhoto, contexts[2], actor, wrongType)).status, 429);
      assert.equal((await upload(product, contexts[0], actor, wrongType)).status, 429);
    });

    // ---- Community image rules ----
    const admin = () => freshActor();
    const send = (route, { method = 'GET', actor = admin(), body } = {}) =>
      request(route, { method, actor, body });
    const uploadTo = (route, field, method, parts, actor = admin()) =>
      request(route, { method, actor, rawBody: formOf(field, parts) });
    const gallery = async (communityId) =>
      rows(
        'SELECT id, display_position, relative_path FROM community_images ' +
          "WHERE community_id = ? AND role = 'gallery' ORDER BY display_position",
        [communityId]
      );
    const insertGalleryRows = async (communityId, count) => {
      for (let position = 1; position <= count; position += 1) {
        await pool.execute(
          'INSERT INTO community_images (community_id, role, display_position, relative_path, ' +
            "mime_type, size_bytes, width, height) VALUES (?, 'gallery', ?, ?, 'image/png', 10, 8, 6)",
          [communityId, position, `communities/${communityId}/gallery/gallery_seed_${position}.png`]
        );
      }
    };

    await t.test('gallery stops at 60', async () => {
      const communityId = await newCommunity();
      const route = `communities/${communityId}/images/gallery`;
      await insertGalleryRows(communityId, 58);
      const twoMore = await uploadTo(route, 'images', 'POST', [
        png(await image()),
        png(await image(), 'b.png')
      ]);
      assert.equal(twoMore.status, 200);
      assert.equal((await gallery(communityId)).length, 60);
      const filesBefore = await uploadedFiles();
      const full = await uploadTo(route, 'images', 'POST', [png(await image())]);
      assert.equal(full.status, 409);
      assert.equal((await gallery(communityId)).length, 60);
      // Refused before the parser stored anything.
      assert.deepEqual(await uploadedFiles(), filesBefore);
      assert.deepEqual(await settleStaging(), []);
    });

    await t.test('a batch that would pass 60 is refused whole', async () => {
      const communityId = await newCommunity();
      await insertGalleryRows(communityId, 59);
      const filesBefore = await uploadedFiles();
      const response = await uploadTo(
        `communities/${communityId}/images/gallery`,
        'images',
        'POST',
        [png(await image()), png(await image(), 'b.png')]
      );
      assert.equal(response.status, 409);
      assert.equal((await gallery(communityId)).length, 59);
      assert.deepEqual(await uploadedFiles(), filesBefore);
    });

    await t.test('concurrent uploads cannot pass 60 or share a position', async () => {
      const communityId = await newCommunity();
      const route = `communities/${communityId}/images/gallery`;
      await insertGalleryRows(communityId, 59);
      const [first, second] = await Promise.all([
        uploadTo(route, 'images', 'POST', [png(await image())]),
        uploadTo(route, 'images', 'POST', [png(await image())])
      ]);
      assert.deepEqual([first.status, second.status].sort(), [200, 409]);
      const stored = await gallery(communityId);
      assert.equal(stored.length, 60);
      assert.deepEqual(
        stored.map((row) => row.display_position),
        Array.from({ length: 60 }, (_, index) => index + 1)
      );
      const files = (await uploadedFiles()).filter((name) =>
        name.startsWith(`communities/${communityId}/gallery/`)
      );
      assert.equal(files.length, 1);
    });

    await t.test('deleting a gallery image closes the gap and retires its file', async () => {
      const communityId = await newCommunity();
      const route = `communities/${communityId}/images/gallery`;
      const uploaded = await uploadTo(route, 'images', 'POST', [
        png(await image()),
        png(await image(), 'b.png'),
        png(await image(), 'c.png')
      ]);
      const ids = (await json(uploaded)).data.files.map((file) => file.id);
      const middle = (await gallery(communityId))[1];
      assert.equal(
        (await send(`communities/${communityId}/images/${ids[1]}`, { method: 'DELETE' })).status,
        200
      );
      assert.deepEqual(
        (await gallery(communityId)).map((row) => [row.id, row.display_position]),
        [
          [ids[0], 1],
          [ids[2], 2]
        ]
      );
      assert.equal(await retirements({ retirement: 'community' }, middle.relative_path), 1);
    });

    await t.test('reorder takes every gallery image once and answers 409 otherwise', async () => {
      const communityId = await newCommunity();
      const uploaded = await uploadTo(
        `communities/${communityId}/images/gallery`,
        'images',
        'POST',
        [png(await image()), png(await image(), 'b.png'), png(await image(), 'c.png')]
      );
      const [a, b, c] = (await json(uploaded)).data.files.map((file) => file.id);
      const order = (imageIds) =>
        send(`communities/${communityId}/images/gallery/order`, {
          method: 'PUT',
          body: { imageIds }
        });
      for (const bad of [
        [a, b],
        [a, a, b, c],
        [a, b, c, 9999999]
      ]) {
        assert.equal((await order(bad)).status, 409);
      }
      assert.deepEqual(
        (await gallery(communityId)).map((row) => row.id),
        [a, b, c]
      );
      const reordered = await order([c, a, b]);
      assert.equal(reordered.status, 200);
      assert.deepEqual(
        (await json(reordered)).data.map((entry) => [entry.id, entry.displayPosition]),
        [
          [c, 1],
          [a, 2],
          [b, 3]
        ]
      );
    });

    await t.test(
      'alt text is stored as given, blanks become null, control characters are 400',
      async () => {
        const communityId = await newCommunity();
        const uploaded = await uploadTo(
          `communities/${communityId}/images/gallery`,
          'images',
          'POST',
          [png(await image())]
        );
        const { id, version } = (await json(uploaded)).data.files[0];
        const patch = (alt) =>
          send(`communities/${communityId}/images/${id}`, { method: 'PATCH', body: { alt } });
        const set = await patch({ th: 'รูปหมู่', en: '' });
        assert.equal(set.status, 200);
        const stored = (await json(set)).data;
        assert.deepEqual(stored.alt, { th: 'รูปหมู่', en: null });
        assert.equal(stored.version, version);
        const [row] = await rows('SELECT alt_th, alt_en FROM community_images WHERE id = ?', [id]);
        assert.deepEqual({ ...row }, { alt_th: 'รูปหมู่', alt_en: null });
        assert.equal((await patch({ en: 'Group photo' })).status, 200);
        const [merged] = await rows('SELECT alt_th, alt_en FROM community_images WHERE id = ?', [
          id
        ]);
        assert.deepEqual({ ...merged }, { alt_th: 'รูปหมู่', alt_en: 'Group photo' });
        assert.equal((await patch({ th: 'a\tb' })).status, 400);
        const cleared = await patch(null);
        assert.equal(cleared.status, 200);
        assert.equal((await json(cleared)).data.alt, null);
      }
    );

    await t.test('a cover is replaced, never deleted', async () => {
      const communityId = await newCommunity();
      const uploaded = await uploadTo(`communities/${communityId}/images/cover`, 'cover', 'POST', [
        png(await image())
      ]);
      const { id } = (await json(uploaded)).data;
      const refused = await send(`communities/${communityId}/images/${id}`, { method: 'DELETE' });
      assert.equal(refused.status, 409);
      assert.equal((await rows('SELECT id FROM community_images WHERE id = ?', [id])).length, 1);
      assert.equal((await request(`communities/${communityId}/images/${id}`)).status, 200);
    });

    await t.test(
      'replacing a cover keeps its row and its alt text and raises the version',
      async () => {
        const communityId = await newCommunity();
        const route = `communities/${communityId}/images/cover`;
        const first = (await json(await uploadTo(route, 'cover', 'POST', [png(await image())])))
          .data;
        const alt = await send(`communities/${communityId}/images/${first.id}`, {
          method: 'PATCH',
          body: { alt: { th: 'ปก', en: 'Cover' } }
        });
        assert.equal(alt.status, 200);
        const second = (await json(await uploadTo(route, 'cover', 'POST', [png(await image())])))
          .data;
        assert.equal(second.id, first.id);
        assert.equal(second.version, first.version + 1);
        assert.deepEqual(second.image.alt, { th: 'ปก', en: 'Cover' });
        const stored = await rows('SELECT id FROM community_images WHERE community_id = ?', [
          communityId
        ]);
        assert.equal(stored.length, 1);
      }
    );

    await t.test('deleting an image in use is refused: use the owner route', async () => {
      const communityId = await newCommunity();
      const itemId = await newItem(communityId);
      const videoId = await newVideo(communityId);
      const memberId = await newMember(communityId);
      const uploads = [
        ['timeline', `communities/${communityId}/timeline/${itemId}/image`, 'image', 'PUT'],
        [
          'video_thumbnail',
          `communities/${communityId}/videos/${videoId}/thumbnail`,
          'thumbnail',
          'PUT'
        ],
        ['person', `communities/${communityId}/members/${memberId}/photo`, 'photo', 'PUT']
      ];
      for (const [role, route, field, method] of uploads) {
        const response = await uploadTo(route, field, method, [png(await image())]);
        assert.equal(response.status, 200, role);
        const [row] = await rows(
          'SELECT id FROM community_images WHERE community_id = ? AND role = ?',
          [communityId, role]
        );
        const refused = await send(`communities/${communityId}/images/${row.id}`, {
          method: 'DELETE'
        });
        assert.equal(refused.status, 409, role);
        assert.match((await json(refused)).message, /through its owner/);
        assert.equal(
          (await rows('SELECT id FROM community_images WHERE id = ?', [row.id])).length,
          1,
          role
        );
      }
    });

    await t.test('removing the owner image through the owner route retires it', async () => {
      const communityId = await newCommunity();
      const itemId = await newItem(communityId);
      const route = `communities/${communityId}/timeline/${itemId}/image`;
      assert.equal((await uploadTo(route, 'image', 'PUT', [png(await image())])).status, 200);
      const [row] = await rows(
        "SELECT relative_path FROM community_images WHERE community_id = ? AND role = 'timeline'",
        [communityId]
      );
      const removed = await send(route, { method: 'DELETE' });
      assert.equal(removed.status, 200);
      assert.equal((await json(removed)).data.image, null);
      assert.equal(
        (
          await rows(
            "SELECT id FROM community_images WHERE community_id = ? AND role = 'timeline'",
            [communityId]
          )
        ).length,
        0
      );
      assert.equal(await retirements({ retirement: 'community' }, row.relative_path), 1);
      assert.equal((await send(route, { method: 'DELETE' })).status, 404);
    });

    await t.test('an image of another community cannot be reached through this one', async () => {
      const first = await newCommunity();
      const second = await newCommunity();
      const uploaded = await uploadTo(`communities/${first}/images/gallery`, 'images', 'POST', [
        png(await image())
      ]);
      const { id } = (await json(uploaded)).data.files[0];
      assert.equal((await request(`communities/${second}/images/${id}`)).status, 404);
      for (const method of ['DELETE', 'PATCH']) {
        const response = await send(`communities/${second}/images/${id}`, {
          method,
          body: { alt: { th: 'x' } }
        });
        assert.equal(response.status, 404, method);
      }
      assert.equal((await gallery(first)).length, 1);
    });

    await t.test('draft community images are public', async () => {
      const communityId = await newCommunity();
      const uploaded = await uploadTo(`communities/${communityId}/images/cover`, 'cover', 'POST', [
        png(await image())
      ]);
      const { url } = (await json(uploaded)).data;
      const [profile] = await rows(
        'SELECT glocal_status FROM community_profiles WHERE community_id = ?',
        [communityId]
      );
      assert.notEqual(profile?.glocal_status, 'published');
      const served = await request(routeOf(url));
      assert.equal(served.status, 200);
      assert.match(served.headers.get('cache-control'), /^public/);
    });

    await t.test('archived community images are not public', async () => {
      const communityId = await newCommunity();
      const uploaded = await uploadTo(`communities/${communityId}/images/cover`, 'cover', 'POST', [
        png(await image())
      ]);
      const { url } = (await json(uploaded)).data;
      assert.equal((await request(routeOf(url))).status, 200);
      await pool.execute("UPDATE communities SET status = 'archived' WHERE id = ?", [communityId]);
      const archived = await request(routeOf(url));
      assert.equal(archived.status, 404);
      assert.equal(archived.headers.get('cache-control'), 'no-store');
      assert.match(archived.headers.get('content-type'), /json/);
      await pool.execute("UPDATE communities SET status = 'active' WHERE id = ?", [communityId]);
      assert.equal((await request(routeOf(url))).status, 200);
    });

    await t.test('a member photo is public only while its member is shown and active', async () => {
      const communityId = await newCommunity();
      const memberId = await newMember(communityId, { shown: 1 });
      const uploaded = await uploadTo(
        `communities/${communityId}/members/${memberId}/photo`,
        'photo',
        'PUT',
        [png(await image())]
      );
      const { url } = (await json(uploaded)).data;
      assert.equal((await request(routeOf(url))).status, 200);

      await pool.execute('UPDATE community_members SET show_on_glocal = 0 WHERE id = ?', [
        memberId
      ]);
      const hidden = await request(routeOf(url));
      assert.equal(hidden.status, 404);
      assert.equal(hidden.headers.get('cache-control'), 'no-store');
      // The signed-in preview still serves it, uncached.
      const preview = await request(`communities/${communityId}/members/${memberId}/photo`, {
        actor: admin()
      });
      assert.equal(preview.status, 200);
      assert.equal(preview.headers.get('cache-control'), 'no-store');

      await pool.execute('UPDATE community_members SET show_on_glocal = 1 WHERE id = ?', [
        memberId
      ]);
      assert.equal((await request(routeOf(url))).status, 200);

      // Linked to an account that is no longer active: not public, whether or not it is shown.
      await pool.execute('UPDATE community_members SET user_id = 90 WHERE id = ?', [memberId]);
      assert.equal((await request(routeOf(url))).status, 404);
      await pool.execute('UPDATE users SET isActive = 1 WHERE id = 90');
      assert.equal((await request(routeOf(url))).status, 200);
      await pool.execute('UPDATE users SET isActive = 0 WHERE id = 90');
    });

    await t.test('a head edits images; a plain member and a stranger do not', async () => {
      const communityId = await newCommunity();
      await pool.execute(
        "INSERT INTO community_members (community_id, user_id, role) VALUES (?, 91, 'head')",
        [communityId]
      );
      const cover = `communities/${communityId}/images/cover`;
      const asHead = await uploadTo(cover, 'cover', 'POST', [png(await image())], 'head');
      assert.equal(asHead.status, 200);
      const before = await uploadedFiles();
      const asOwner = await uploadTo(cover, 'cover', 'POST', [png(await image())], 'owner');
      assert.equal(asOwner.status, 403);
      assert.deepEqual(await uploadedFiles(), before);
      await pool.execute("UPDATE communities SET status = 'archived' WHERE id = ?", [communityId]);
      const archived = await uploadTo(cover, 'cover', 'POST', [png(await image())], 'head');
      assert.equal(archived.status, 409);
      assert.deepEqual(await uploadedFiles(), before);
      // An admin may still replace the cover of an archived community.
      assert.equal(
        (await uploadTo(cover, 'cover', 'POST', [png(await image())], admin())).status,
        200
      );
    });
  }
);
