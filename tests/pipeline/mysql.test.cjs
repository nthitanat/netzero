const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { generateKeyPairSync } = require('node:crypto');
const { once } = require('node:events');
const { mkdtemp, mkdir, readdir, readFile, rm, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const mysql = require('../../netzero-server/node_modules/mysql2/promise');

const root = path.join(__dirname, '../..');
const fromMain = (relative) => require('../../netzero-server/' + relative);
const fromChat = (relative) => require('../../netzero-chat-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;

async function startDatabase(t, scratch) {
  const datadir = path.join(scratch, 'data');
  const socketPath = path.join(scratch, 'mysql.sock');
  const args = ['--no-defaults', '--datadir=' + datadir];
  await mkdir(datadir);
  const setup = spawnSync(mysqld, [...args, '--initialize-insecure'], {
    encoding: 'utf8',
    timeout: 30000
  });
  assert.equal(setup.status, 0, 'Failed to initialize the isolated MySQL fixture');
  const server = spawn(
    mysqld,
    [
      ...args,
      '--skip-networking',
      '--mysqlx=OFF',
      '--socket=' + socketPath,
      '--pid-file=' + path.join(scratch, 'mysqld.pid')
    ],
    { stdio: 'ignore' }
  );
  const exited = once(server, 'exit');
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM');
    await exited;
    await rm(scratch, { recursive: true, force: true });
  });

  let control;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      control = await mysql.createConnection({ user: 'root', socketPath, connectTimeout: 500 });
      break;
    } catch {
      await delay(100);
    }
  }
  assert.ok(control, 'The isolated MySQL fixture did not open its socket');
  const [[settings]] = await control.query(
    'SELECT @@datadir AS datadir, @@skip_networking AS localOnly, VERSION() AS version'
  );
  assert.ok(settings.datadir.endsWith(path.relative('/tmp', datadir) + '/'));
  assert.equal(settings.localOnly, 1);
  t.diagnostic('Fixture MySQL ' + settings.version);
  await control.query('CREATE DATABASE netzero_fixture');
  await control.end();
  return mysql.createPool({
    user: 'root',
    socketPath,
    database: 'netzero_fixture',
    connectionLimit: 10,
    queueLimit: 30,
    timezone: 'Z'
  });
}

function bindChatFixturePool(pool) {
  const { createTransactionRunner, createReadRunner } = fromChat('src/config/withTransaction');
  const database = fromChat('src/config/database');
  database.pool = pool;
  database.withTransaction = createTransactionRunner(pool);
  database.withDatabaseRead = createReadRunner(pool);
}

async function seed(pool) {
  const schema = path.join(root, 'netzero-server/sql/seed/create');
  for (const name of (await readdir(schema)).filter((name) => name.endsWith('.sql')).sort()) {
    await pool.query(await readFile(path.join(schema, name), 'utf8'));
  }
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

function bindFixturePool(pool) {
  const { createTransactionRunner, createReadRunner } = fromMain('src/config/withTransaction');
  const database = fromMain('src/config/database');
  database.pool = pool;
  database.withTransaction = createTransactionRunner(pool);
  database.withDatabaseRead = createReadRunner(pool);
}

async function createHttpFixture(t, scratch) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const issuer = 'urn:netzero:pipeline-test';
  const verifyFile = path.join(scratch, 'access-verify.json');
  const encoded = publicKey.export({ type: 'spki', format: 'pem' });
  await writeFile(verifyFile, JSON.stringify([{ kid: 'fixture', pem: encoded }]), { mode: 0o600 });
  process.env.JWT_ISSUER = issuer;
  process.env.JWT_ACCESS_VERIFY_KEYS_FILE = verifyFile;
  process.env.LOCAL_REFRESH_ENABLED = 'false';
  process.env.ASEM_SSO_ENABLED = 'false';
  process.env.GLOCAL_LOCAL_AUTH_ENABLED = 'false';
  const { createJwtProfile, issueAccessToken } = fromMain('src/security/jwtProfile');
  const profile = createJwtProfile({
    issuer,
    audience: 'netzero-api',
    tokenUse: 'access',
    verificationKeys: { fixture: publicKey },
    signingKey: { kid: 'fixture', key: privateKey }
  });
  const tokens = Object.fromEntries(
    ['seller', 'user', 'admin'].map((role, index) => [
      role,
      issueAccessToken({
        actor: { userId: index + 1, email: role + '@example.test', role },
        session: {
          id: Buffer.alloc(32, index + 1).toString('base64url'),
          clientId: 'netzero-public',
          credentialGeneration: 0
        },
        profile
      })
    ])
  );
  const app = fromMain('node_modules/express')();
  const lifecycle = fromMain('src/middleware/requestLifecycle');
  const { errorHandler } = fromMain('src/middleware/errorHandler');
  app.use(lifecycle.createRequestLifecycle({ log: () => {} }));
  app.use(fromMain('node_modules/express').json());
  for (const [mount, router] of [
    ['products', 'product'],
    ['events', 'event'],
    ['user-events', 'userEvent']
  ]) {
    app.use('/api/v1/' + mount, fromMain('src/routes/' + router + 'Routes'));
  }
  app.use(errorHandler);
  const http = app.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(async () => {
    await new Promise((resolve) => http.close(resolve));
  });
  return function request(route, { method = 'GET', role, body, rawBody, headers = {} } = {}) {
    return fetch('http://127.0.0.1:' + http.address().port + '/api/v1/' + route, {
      method,
      headers: {
        ...headers,
        ...(role && { Authorization: 'Bearer ' + tokens[role] }),
        ...(body && { 'Content-Type': 'application/json' })
      },
      ...(body && { body: JSON.stringify(body) }),
      ...(rawBody && { body: rawBody, duplex: 'half' }),
      signal: AbortSignal.timeout(10000)
    });
  };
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
    const request = await createHttpFixture(t, scratch);

    await t.test(
      'startup readiness requires the event management schema and a unique membership index',
      async () => {
        const { verifyPipelineReadiness } = fromMain('src/config/pipelineReadiness');
        await verifyPipelineReadiness({ tx: pool, productImageRetirementEnabled: true });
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
            role: 'seller',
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
          role: 'seller',
          body: { title: 'Fixture', event_date: eventDate }
        });
        assert.equal(created.status, 201);
        const { data } = await created.json();
        const join = () =>
          request('user-events/join', {
            method: 'POST',
            role: 'user',
            body: { userId: 2, eventId: data.id }
          });
        const statuses = (await Promise.all([join(), join()]))
          .map((response) => response.status)
          .sort();
        assert.deepEqual(statuses, [201, 409]);
        const edit = (role) =>
          request('events/' + data.id, { method: 'PUT', role, body: { title: 'Updated' } });
        assert.equal((await edit('user')).status, 403);
        assert.equal((await edit('seller')).status, 200);
        assert.equal((await edit('admin')).status, 200);
        assert.equal((await request('user-events/event/' + data.id + '/users')).status, 401);
        assert.equal(
          (await request('user-events/event/' + data.id + '/users', { role: 'user' })).status,
          403
        );
        assert.equal(
          (await request('user-events/event/' + data.id + '/users', { role: 'seller' })).status,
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
          (await request('events/' + data.id, { method: 'DELETE', role: 'seller' })).status,
          409
        );
        const cancelled = await request('events/' + data.id + '/cancel', {
          method: 'PUT',
          role: 'seller'
        });
        assert.equal(cancelled.status, 200);
        assert.equal(await findEventStock(lookup), null);
        await pool.execute('DELETE FROM event_products WHERE event_id = ?', [data.id]);
        assert.equal(
          (await request('events/' + data.id, { method: 'DELETE', role: 'user' })).status,
          403
        );
        assert.equal(
          (await request('events/' + data.id, { method: 'DELETE', role: 'seller' })).status,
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
          role: 'seller',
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
          'https://fixture.example.test/netzero-api/api/v1/products/2/thumbnail'
        );
        const image = await request('products/2/thumbnail', { headers: { Range: 'bytes=0-2' } });
        assert.equal(image.status, 206);
        assert.equal(await image.text(), 'sam');
        const deleted = await request('products/2', { method: 'DELETE', role: 'seller' });
        assert.equal(deleted.status, 200);
        const missing = await request('products/2/thumbnail');
        assert.equal(missing.status, 404);
        assert.equal(missing.headers.get('cache-control'), 'no-store');
        assert.equal((await readFile(target)).toString(), 'sample');

        const { cleanup } = fromMain('src/services/ProductImageRetirementService');
        assert.equal((await cleanup()).examined, 0);
        await pool.execute(
          'UPDATE product_image_retirements SET delete_after = NOW() WHERE product_id = 2'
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
