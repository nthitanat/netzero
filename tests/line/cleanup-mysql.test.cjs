const assert = require('node:assert/strict');
const { mkdtemp } = require('node:fs/promises');
const test = require('node:test');
const { startDatabase, applyCanonicalSchema } = require('../support/isolatedMysql.cjs');

const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;
const NOW = 2_000_000_000; // epoch seconds
const DAY = 86400;
const USER = 'U' + 'a'.repeat(32);

test(
  'LINE retention cleanup on MySQL: only expired rows, in bounded batches',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 120000
  },
  async (t) => {
    const scratch = await mkdtemp('/tmp/netzero-line-cleanup-');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);

    const { createTransactionRunner } = fromMain('src/config/withTransaction');
    const { createLineCleanupService } = fromMain('src/services/LineCleanupService');
    const withTransaction = createTransactionRunner(pool);
    const clock = { now: () => NOW * 1000 };
    const count = async (table) => (await pool.query(`SELECT COUNT(*) AS n FROM ${table}`))[0][0].n;
    const idsOf = async (table, column) =>
      (await pool.query(`SELECT CAST(${column} AS CHAR) AS id FROM ${table} ORDER BY ${column}`))[0]
        .map((row) => row.id)
        .sort();
    const clear = async () => {
      for (const table of [
        'line_webhook_events',
        'line_bot_messages',
        'assistant_conversations',
        'line_order_tickets',
        'line_link_changes'
      ]) {
        await pool.query(`DELETE FROM ${table}`);
      }
    };

    const [owner] = (
      await pool.query(
        `INSERT INTO users (email, password, firstName, lastName, role)
         VALUES ('owner@example.com', 'x', 'Owner', 'Tester', 'user')`
      )
    ).slice(0, 1);
    const [product] = (
      await pool.query(
        `INSERT INTO products (title, price, category, type, user_id)
         VALUES ('Rice', 50, 'food-beverage', 'market', ?)`,
        [owner.insertId]
      )
    ).slice(0, 1);
    const productId = product.insertId;

    // One row on each side of every cutoff: `old` is past it, `fresh` is inside it.
    const seedBoundaryRows = async () => {
      await pool.query('INSERT INTO line_webhook_events (event_id, received_at) VALUES ?', [
        [
          ['event-old', NOW - DAY - 1],
          ['event-edge', NOW - DAY],
          ['event-fresh', NOW - 60]
        ]
      ]);
      await pool.query(
        'INSERT INTO line_bot_messages (message_id, conversation_key, sent_at) VALUES ?',
        [
          [
            ['600000000000000001', 'line:user:' + USER, NOW - DAY - 1],
            ['600000000000000002', 'line:user:' + USER, NOW - DAY],
            ['600000000000000003', 'line:user:' + USER, NOW - 60]
          ]
        ]
      );
      await pool.query(
        'INSERT INTO assistant_conversations (conversation_key, role, content, created_at) VALUES ?',
        [
          [
            ['line:user:' + USER, 'user', 'old turn', NOW - 7 * DAY - 1],
            ['line:user:' + USER, 'user', 'edge turn', NOW - 7 * DAY],
            ['line:user:' + USER, 'user', 'two days old', NOW - 2 * DAY],
            ['line:user:' + USER, 'assistant', 'fresh turn', NOW - 60]
          ]
        ]
      );
      await pool.query(
        `INSERT INTO line_order_tickets (id, line_user_id, product_id, quantity, expires_at, used_at)
         VALUES ?`,
        [
          [
            ['ticket-expired-long-ago', USER, productId, 1, NOW - DAY - 1, null],
            ['ticket-expired-used', USER, productId, 1, NOW - 2 * DAY, NOW - 2 * DAY - 600],
            ['ticket-edge', USER, productId, 1, NOW - DAY, null],
            ['ticket-just-expired', USER, productId, 1, NOW - 60, null],
            ['ticket-live', USER, productId, 1, NOW + 1800, null]
          ]
        ]
      );
      await pool.query(
        `INSERT INTO line_link_changes
         (id, line_user_id, from_user_id, to_user_id, moved_reservation_ids, created_at, expires_at)
         VALUES ?`,
        [
          [
            [
              'change-old',
              USER,
              null,
              owner.insertId,
              '[]',
              NOW - 30 * DAY - 1,
              NOW - 23 * DAY - 1
            ],
            ['change-edge', USER, null, owner.insertId, '[]', NOW - 30 * DAY, NOW - 23 * DAY],
            ['change-week', USER, null, owner.insertId, '[]', NOW - 8 * DAY, NOW - DAY],
            ['change-fresh', USER, null, owner.insertId, '[]', NOW - 60, NOW + 7 * DAY]
          ]
        ]
      );
    };

    await t.test('cleanup removes only expired rows', async () => {
      await clear();
      await seedBoundaryRows();
      const { cleanup } = createLineCleanupService({ withTransaction, clock });
      // Past the cutoff: 1 event, 1 bot message, 1 turn, 2 tickets, 1 link change.
      assert.equal(await cleanup(), 6);
      assert.deepEqual(await idsOf('line_webhook_events', 'event_id'), [
        'event-edge',
        'event-fresh'
      ]);
      assert.deepEqual(await idsOf('line_bot_messages', 'message_id'), [
        '600000000000000002',
        '600000000000000003'
      ]);
      assert.deepEqual(
        (
          await pool.query('SELECT content FROM assistant_conversations ORDER BY created_at')
        )[0].map((row) => row.content),
        ['edge turn', 'two days old', 'fresh turn']
      );
      assert.deepEqual(await idsOf('line_order_tickets', 'id'), [
        'ticket-edge',
        'ticket-just-expired',
        'ticket-live'
      ]);
      assert.deepEqual(await idsOf('line_link_changes', 'id'), [
        'change-edge',
        'change-fresh',
        'change-week'
      ]);
      // Nothing else expired, so a second run removes nothing; the product and user stay.
      assert.equal(await cleanup(), 0);
      assert.equal(await count('products'), 1);
      assert.equal(await count('users'), 1);
    });

    await t.test('batches hold 100 rows and one call runs at most 10 batches', async () => {
      await clear();
      const rows = Array.from({ length: 1230 }, (_, i) => [
        'bulk-' + String(i).padStart(5, '0'),
        NOW - 2 * DAY - i
      ]);
      await pool.query('INSERT INTO line_webhook_events (event_id, received_at) VALUES ?', [rows]);
      await pool.query('INSERT INTO line_webhook_events (event_id, received_at) VALUES (?, ?)', [
        'bulk-fresh',
        NOW - 5
      ]);
      const statements = [];
      const spying = (work) =>
        withTransaction((tx) =>
          work({
            execute: (sql, values) => {
              statements.push(sql);
              return tx.execute(sql, values);
            }
          })
        );
      const { cleanup } = createLineCleanupService({ withTransaction: spying, clock });
      // 10 batches in all: the four other tables answer once with an empty batch, which leaves
      // six full batches for the events.
      assert.equal(await cleanup(), 600);
      assert.equal(statements.length, 10);
      assert.ok(
        statements.every((sql) => /^DELETE FROM \w+ WHERE .+ ORDER BY .+ LIMIT 100$/.test(sql))
      );
      assert.equal(await count('line_webhook_events'), 631);
      // The oldest rows go first: the survivors are the 630 newest expired rows and the fresh one.
      const [[oldestLeft]] = await pool.query(
        'SELECT MIN(received_at) AS m FROM line_webhook_events'
      );
      assert.equal(oldestLeft.m, NOW - 2 * DAY - 1229 + 600);
      statements.length = 0;
      assert.equal(await cleanup(), 600);
      assert.equal(statements.length, 10);
      assert.equal(await cleanup(), 30);
      assert.deepEqual(await idsOf('line_webhook_events', 'event_id'), ['bulk-fresh']);
    });

    await t.test('a full table does not starve the others within a call', async () => {
      await clear();
      await pool.query('INSERT INTO line_webhook_events (event_id, received_at) VALUES ?', [
        Array.from({ length: 2000 }, (_, i) => [
          'flood-' + String(i).padStart(5, '0'),
          NOW - 3 * DAY
        ])
      ]);
      await pool.query(
        'INSERT INTO assistant_conversations (conversation_key, role, content, created_at) VALUES ?',
        [[['line:user:' + USER, 'user', 'old', NOW - 9 * DAY]]]
      );
      const { cleanup } = createLineCleanupService({ withTransaction, clock });
      const removed = await cleanup();
      assert.equal(await count('assistant_conversations'), 0);
      assert.equal(removed, 1 + 100 * 6);
    });

    await t.test('a database failure is swallowed and only a code is logged', async () => {
      const logged = [];
      const failing = createLineCleanupService({
        withTransaction: async () => {
          throw Object.assign(new Error('Table x at 10.0.0.1 secret detail'), {
            code: 'ER_LOCK_DEADLOCK'
          });
        },
        clock,
        log: (level, message, data) => logged.push([level, message, data])
      });
      assert.equal(await failing.cleanup(), 0);
      assert.deepEqual(logged, [['warn', 'LINE cleanup failed', { code: 'ER_LOCK_DEADLOCK' }]]);

      // A failure after some batches keeps the count of what was removed.
      await clear();
      await pool.query('INSERT INTO line_webhook_events (event_id, received_at) VALUES ?', [
        [['gone-1', NOW - 3 * DAY]]
      ]);
      let calls = 0;
      const later = createLineCleanupService({
        withTransaction: (work) => {
          calls += 1;
          if (calls > 1) throw new Error('dropped connection');
          return withTransaction(work);
        },
        clock,
        log: (level, message, data) => logged.push([level, message, data])
      });
      assert.equal(await later.cleanup(), 1);
      assert.deepEqual(logged.at(-1), [
        'warn',
        'LINE cleanup failed',
        { code: 'LINE_EVENT_FAILED' }
      ]);
    });
  }
);
