const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readdir, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');

const fromMain = (relative) => require('../../netzero-server/' + relative);
const fromChat = (relative) => require('../../netzero-chat-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool,
  createHttpFixture
} = require('../support/isolatedMysql.cjs');

function bindChatFixturePool(pool) {
  const { createTransactionRunner, createReadRunner } = fromChat('src/config/withTransaction');
  const database = fromChat('src/config/database');
  database.pool = pool;
  database.withTransaction = createTransactionRunner(pool);
  database.withDatabaseRead = createReadRunner(pool);
}

async function seed(pool) {
  await applyCanonicalSchema(pool);
  await pool.execute(
    'INSERT INTO users (id, email, password, firstName, lastName, role) VALUES ' +
      "(1, 'owner@example.test', 'fixture', 'Test', 'Owner', 'seller')," +
      "(2, 'member@example.test', 'fixture', 'Test', 'Member', 'user')," +
      "(3, 'admin@example.test', 'fixture', 'Test', 'Admin', 'admin')"
  );
  await pool.execute(
    'INSERT INTO products (id, title, description, category, price, type, user_id, stock_quantity, unassigned_stock_quantity) ' +
      "VALUES (1, 'Fixture locked', '', 'fixture', 50, 'market', 1, 4, 4), " +
      "(2, 'Fixture available', '', 'fixture', 60, 'market', 1, 5, 5)"
  );
}

test(
  'isolated MySQL exercises cancellation, write admission, organizer rights and media retirement',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 45000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    const scratch = await mkdtemp('/tmp/netzero-pipeline-');
    process.env.UPLOAD_DIR = path.join(scratch, 'uploads');
    process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://fixture.example.test/netzero-api';
    process.env.PRODUCT_IMAGE_RETIREMENT_ENABLED = 'true';
    process.env.PRODUCT_UPLOAD_MAX_BYTES = '8192';
    await mkdir(process.env.UPLOAD_DIR);
    const cleanup = [];
    t.after(async () => {
      for (const dispose of cleanup.reverse()) await dispose();
    });
    const pool = await startDatabase(t, scratch);
    cleanup.push(() => pool.end());
    await seed(pool);
    bindFixturePool(pool);
    const request = await createHttpFixture(t, scratch, {
      actors: {
        seller: { userId: 1, role: 'seller' },
        user: { userId: 2, role: 'user' },
        admin: { userId: 3, role: 'admin' }
      },
      mounts: [
        ['products', 'product'],
        ['events', 'event'],
        ['user-events', 'userEvent']
      ]
    });

    await t.test(
      'startup readiness requires the event management schema and a unique membership index',
      async () => {
        const { verifyPipelineReadiness } = fromMain('src/config/pipelineReadiness');
        await verifyPipelineReadiness({ tx: pool, imageRetirementEnabled: true });
        await pool.query(
          'ALTER TABLE user_events DROP INDEX unique_user_event, ADD KEY unique_user_event (user_id, event_id)'
        );
        try {
          await assert.rejects(verifyPipelineReadiness({ tx: pool }), {
            code: 'PIPELINE_SCHEMA_NOT_READY'
          });
        } finally {
          await pool.query(
            'ALTER TABLE user_events DROP INDEX unique_user_event, ADD UNIQUE KEY unique_user_event (user_id, event_id)'
          );
        }
      }
    );

    await t.test(
      'pre-commit cancellation rolls back a real SQL write and restores capacity',
      async () => {
        const control = new AbortController();
        const reason = new Error('request disconnected');
        const { withTransaction } = fromMain('src/config/database');
        await assert.rejects(
          withTransaction(
            async (tx) => {
              await tx.execute("UPDATE products SET title = 'Cancelled' WHERE id = 1");
              control.abort(reason);
            },
            { signal: control.signal }
          ),
          (error) => error === reason
        );
        const [[row]] = await pool.execute('SELECT title FROM products WHERE id = 1');
        assert.equal(row.title, 'Fixture locked');
      }
    );

    await t.test(
      'a waiting statement settles or is evicted safely before the next operation',
      async () => {
        const lock = await pool.getConnection();
        const controller = new AbortController();
        const { createTransactionRunner } = fromMain('src/config/withTransaction');
        const write = createTransactionRunner(pool, { cleanupTimeoutMs: 150 });
        await lock.beginTransaction();
        await lock.execute('SELECT id FROM products WHERE id = 1 FOR UPDATE');
        try {
          let resolveStart;
          const started = new Promise((resolve) => {
            resolveStart = resolve;
          });
          const writes = write(
            async (tx) => {
              const updating = tx.execute("UPDATE products SET title = 'After abort' WHERE id = 1");
              resolveStart();
              await updating;
            },
            { signal: controller.signal }
          );
          const rejected = assert.rejects(writes, (error) => error === controller.signal.reason);
          await started;
          await delay(30);
          controller.abort(new Error('request disconnected'));
          await rejected;
        } finally {
          await lock.rollback();
          lock.release();
        }
        const [[row]] = await pool.execute('SELECT title FROM products WHERE id = 1');
        assert.equal(row.title, 'Fixture locked');
      }
    );

    await t.test(
      'an unrelated HTTP read succeeds while a locked product exhausts the writer budget',
      async () => {
        const lock = await pool.getConnection();
        await lock.beginTransaction();
        await lock.execute('SELECT id FROM products WHERE id = 1 FOR UPDATE');
        const results = [];
        const startWrite = (index) =>
          request('products/1', {
            method: 'PUT',
            actor: 'seller',
            body: { title: 'Updated ' + index }
          }).then((response) => {
            results.push(response.status);
            return response.status;
          });
        const writes = Array.from({ length: 12 }, (_, index) => startWrite(index));
        let statuses;
        try {
          for (let attempt = 0; attempt < 50 && results.length === 0; attempt += 1) await delay(10);
          assert.ok(results.includes(503));
          const startedAt = performance.now();
          const response = await request('products/2', {
            headers: { 'X-Forwarded-Host': 'forged.invalid' }
          });
          assert.equal(response.status, 200);
          assert.equal((await response.json()).data.title, 'Fixture available');
          t.diagnostic(
            'Unrelated detail during row lock: ' + Math.round(performance.now() - startedAt) + ' ms'
          );
        } finally {
          await lock.rollback();
          lock.release();
          statuses = await Promise.all(writes);
        }
        assert.equal(statuses.filter((status) => status === 200).length, 6);
        assert.equal(statuses.filter((status) => status === 503).length, 6);
      }
    );

    await t.test(
      'concurrent joins leave one membership and cannot grant event management',
      async () => {
        const eventDate = new Date(Date.now() + 86400000 * 7).toISOString();
        const created = await request('events', {
          method: 'POST',
          actor: 'seller',
          body: { title: 'Fixture', event_date: eventDate }
        });
        assert.equal(created.status, 201);
        const { data } = await created.json();
        const join = () =>
          request('user-events/join', {
            method: 'POST',
            actor: 'user',
            body: { userId: 2, eventId: data.id }
          });
        const statuses = (await Promise.all([join(), join()]))
          .map((response) => response.status)
          .sort();
        assert.deepEqual(statuses, [201, 409]);
        const edit = (actor) =>
          request('events/' + data.id, { method: 'PUT', actor, body: { title: 'Updated' } });
        assert.equal((await edit('user')).status, 403);
        assert.equal((await edit('seller')).status, 200);
        assert.equal((await edit('admin')).status, 200);
        assert.equal((await request('user-events/event/' + data.id + '/users')).status, 401);
        assert.equal(
          (await request('user-events/event/' + data.id + '/users', { actor: 'user' })).status,
          403
        );
        assert.equal(
          (await request('user-events/event/' + data.id + '/users', { actor: 'seller' })).status,
          200
        );
        await pool.execute(
          "INSERT INTO event_products (event_id, product_id, event_price, stock_quantity, status) VALUES (?, 1, 10, 3, 'pending')",
          [data.id]
        );
        const { findEventStock } = fromMain('src/models/ReservationStock');
        const lookup = { eventId: data.id, productId: 1 };
        assert.equal(await findEventStock(lookup), null);
        await pool.execute("UPDATE event_products SET status = 'confirmed' WHERE event_id = ?", [
          data.id
        ]);
        assert.equal((await findEventStock(lookup)).stockQuantity, 3);
        assert.equal(
          (await request('events/' + data.id, { method: 'DELETE', actor: 'seller' })).status,
          409
        );
        const cancelled = await request('events/' + data.id + '/cancel', {
          method: 'PUT',
          actor: 'seller'
        });
        assert.equal(cancelled.status, 200);
        assert.equal(await findEventStock(lookup), null);
        await pool.execute('DELETE FROM event_products WHERE event_id = ?', [data.id]);
        assert.equal(
          (await request('events/' + data.id, { method: 'DELETE', actor: 'user' })).status,
          403
        );
        assert.equal(
          (await request('events/' + data.id, { method: 'DELETE', actor: 'seller' })).status,
          200
        );
      }
    );

    await t.test(
      'the aggregate upload limit rejects chunked requests and removes staged files',
      async () => {
        async function* multipart() {
          yield Buffer.from(
            '--fixture-boundary\r\nContent-Disposition: form-data; name="images"; filename="fixture.png"\r\nContent-Type: image/png\r\n\r\n'
          );
          yield Buffer.alloc(4096);
          yield Buffer.alloc(8192);
          yield Buffer.from('\r\n--fixture-boundary--\r\n');
        }
        const response = await request('products/1/upload/images', {
          method: 'POST',
          actor: 'seller',
          rawBody: multipart(),
          headers: { 'Content-Type': 'multipart/form-data; boundary=fixture-boundary' }
        });
        assert.equal(response.status, 413);
        assert.equal((await response.json()).code, 'PAYLOAD_TOO_LARGE');
        let files = [];
        try {
          files = await readdir(path.join(process.env.UPLOAD_DIR, 'products/images/1'));
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        assert.deepEqual(files, []);
      }
    );

    await t.test(
      'media survives until retirement and is unavailable after parent deletion',
      async () => {
        const relativePath =
          'products/thumbnail/2/thumbnail_2_12345678-1234-1234-1234-123456789abc.png';
        const target = path.join(process.env.UPLOAD_DIR, relativePath);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, Buffer.from('sample'));
        await pool.execute(
          "INSERT INTO product_images (product_id, role, relative_path, mime_type, size_bytes) VALUES (2, 'thumbnail', ?, 'image/png', 6)",
          [relativePath]
        );
        const detail = await request('products/2');
        assert.equal(
          (await detail.json()).data.thumbnail_url,
          'https://fixture.example.test/netzero-api/api/v1/products/2/thumbnail?v=1'
        );
        const image = await request('products/2/thumbnail', { headers: { Range: 'bytes=0-2' } });
        assert.equal(image.status, 206);
        assert.equal(await image.text(), 'sam');
        const deleted = await request('products/2', { method: 'DELETE', actor: 'seller' });
        assert.equal(deleted.status, 200);
        const missing = await request('products/2/thumbnail');
        assert.equal(missing.status, 404);
        assert.equal(missing.headers.get('cache-control'), 'no-store');
        assert.equal((await readFile(target)).toString(), 'sample');

        const { cleanup } = fromMain('src/services/ImageRetirementService');
        assert.equal((await cleanup()).examined, 0);
        await pool.execute(
          "UPDATE image_retirements SET delete_after = NOW() WHERE resource = 'product' AND resource_id = 2"
        );
        assert.equal((await cleanup()).examined, 1);
        assert.equal((await cleanup({ dryRun: false })).removed, 1);
        await assert.rejects(readFile(target), { code: 'ENOENT' });
        assert.equal((await cleanup({ dryRun: false })).removed, 0);
      }
    );

    await t.test('a stale provider lookup cannot undo a completed Glocal check-in', async () => {
      const checkins = fromMain('src/models/GlocalCheckin');
      const identity = {
        surveyId: 'fixture',
        identifierType: 'email',
        identifierValue: 'fixture@example.test'
      };
      const completed = await checkins.upsert({
        ...identity,
        status: 'completed',
        surveyMonkeyResponseId: 'fixture-response',
        completedAt: new Date()
      });
      const stale = await checkins.upsert({
        ...identity,
        status: 'not_started',
        lastSyncedAt: new Date(Date.now() - 3600000)
      });
      assert.equal(stale.status, 'completed');
      assert.equal(stale.surveyMonkeyResponseId, 'fixture-response');
      assert.deepEqual(stale.completedAt, completed.completedAt);
      assert.equal(
        await checkins.hasCompletedProviderResponse({
          surveyId: 'fixture',
          responseId: 'fixture-response'
        }),
        true
      );
    });

    await t.test(
      'a repeat AI survey operation observes the same committed attempt while evaluation is in flight',
      async () => {
        process.env.CHAT_SURVEY_IDEMPOTENCY_ENABLED = 'true';
        bindChatFixturePool(pool);
        await pool.execute(
          "INSERT INTO products_survey_question (id, question_id, question_text) VALUES ('fixture-id', 'q1', 'Fixture question')"
        );
        const client = fromChat('src/adapters/productSurveyAiClient');
        const evaluate = client.evaluateSurvey;
        const { evaluateProductSurvey, getSurveyResponse } = fromChat(
          'src/services/AiProductSurveyService'
        );
        let calls = 0;
        let signalStart;
        let finishEvaluation;
        const started = new Promise((resolve) => {
          signalStart = resolve;
        });
        const stop = new Promise((resolve) => {
          finishEvaluation = resolve;
        });
        client.evaluateSurvey = async () => {
          calls += 1;
          signalStart();
          await stop;
          return {
            result: { status: 'pass', overall_score: 80, alignment_level: 'consistent' },
            rawText: '{}'
          };
        };
        const input = {
          actor: { userId: 1 },
          productId: '1',
          idempotencyKey: 'pipeline-fixture-operation',
          answers: [{ questionId: 'q1', score: 7 }]
        };
        const original = evaluateProductSurvey(input);
        try {
          await Promise.race([started, original]);
          const pending = await evaluateProductSurvey(input);
          assert.equal(pending.status, 'pending_ai');
          await assert.rejects(
            evaluateProductSurvey({ ...input, answers: [{ questionId: 'q1', score: 8 }] }),
            { code: 'CONFLICT' }
          );
          finishEvaluation();
          const completed = await original;
          assert.equal(completed.surveyResponseId, pending.surveyResponseId);
          assert.equal((await evaluateProductSurvey(input)).status, 'passed');
          assert.equal(calls, 1);
          assert.equal(
            (
              await getSurveyResponse({
                surveyResponseId: pending.surveyResponseId,
                actor: { userId: 2, role: 'user' }
              })
            ).canViewPrivate,
            false
          );
          assert.equal(
            (
              await getSurveyResponse({
                surveyResponseId: pending.surveyResponseId,
                actor: { userId: 1, role: 'seller' }
              })
            ).answers.length,
            1
          );
          await pool.execute('DELETE FROM products WHERE id = 1');
          assert.equal(
            (await evaluateProductSurvey(input)).surveyResponseId,
            pending.surveyResponseId
          );
        } finally {
          finishEvaluation();
          await original.catch(() => {});
          client.evaluateSurvey = evaluate;
        }
      }
    );
  }
);
