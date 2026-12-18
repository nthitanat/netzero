const assert = require('node:assert/strict');
const { mkdtemp } = require('node:fs/promises');
const test = require('node:test');
const { startDatabase, applyCanonicalSchema } = require('../support/isolatedMysql.cjs');

const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;
const USER_A = 'U' + 'a'.repeat(32);
const USER_B = 'U' + 'b'.repeat(32);
const GROUP = 'C' + 'c'.repeat(32);

test(
  'LINE event records on MySQL: event dedupe, bot message ids, conversation history, one run per redelivery',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 120000
  },
  async (t) => {
    const scratch = await mkdtemp('/tmp/netzero-line-events-');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);

    const { createTransactionRunner } = fromMain('src/config/withTransaction');
    const LineWebhookEvent = fromMain('src/models/LineWebhookEvent');
    const LineBotMessage = fromMain('src/models/LineBotMessage');
    const AssistantConversation = fromMain('src/models/AssistantConversation');
    const withTransaction = createTransactionRunner(pool);

    await t.test('insertIfNew records an id once, also under concurrent inserts', async () => {
      const id = '01JEVENT00000000000000000A';
      assert.equal(
        await withTransaction((tx) => LineWebhookEvent.insertIfNew(id, { tx, receivedAt: 100 })),
        true
      );
      assert.equal(
        await withTransaction((tx) => LineWebhookEvent.insertIfNew(id, { tx, receivedAt: 101 })),
        false
      );
      const racing = '01JEVENT00000000000000000B';
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          withTransaction((tx) => LineWebhookEvent.insertIfNew(racing, { tx, receivedAt: 102 }))
        )
      );
      assert.deepEqual(results.sort(), [false, false, true]);
      const [rows] = await pool.query(
        'SELECT event_id, received_at FROM line_webhook_events ORDER BY event_id'
      );
      assert.deepEqual(
        rows.map((row) => [row.event_id, Number(row.received_at)]),
        [
          [id, 100],
          [racing, 102]
        ]
      );
      await assert.rejects(
        withTransaction((tx) => LineWebhookEvent.insertIfNew('x'.repeat(65), { tx, receivedAt: 1 }))
      );
    });

    await t.test('bot message ids are stored and found by id', async () => {
      const key = `line:group:${GROUP}:${USER_A}`;
      await withTransaction((tx) =>
        LineBotMessage.insertMany(
          {
            messageIds: ['510000000000000001', '510000000000000002'],
            conversationKey: key,
            sentAt: 5
          },
          { tx }
        )
      );
      // A repeated id is harmless.
      await withTransaction((tx) =>
        LineBotMessage.insertMany(
          { messageIds: ['510000000000000002'], conversationKey: key, sentAt: 6 },
          { tx }
        )
      );
      const found = await withTransaction((tx) =>
        LineBotMessage.findExisting(['510000000000000002', '510000000000000009'], { tx })
      );
      assert.deepEqual([...found], ['510000000000000002']);
      const none = await withTransaction((tx) => LineBotMessage.findExisting([], { tx }));
      assert.equal(none.size, 0);
      const [rows] = await pool.query(
        'SELECT CAST(conversation_key AS CHAR) AS k, sent_at FROM line_bot_messages ORDER BY message_id'
      );
      assert.deepEqual(
        rows.map((row) => [row.k, Number(row.sent_at)]),
        [
          [key, 5],
          [key, 5]
        ]
      );
    });

    await t.test(
      'history is the newest 6 turns within the window, oldest first, per key',
      async () => {
        const key = 'line:user:' + USER_A;
        const other = 'line:user:' + USER_B;
        const turns = [];
        // Two turns older than the window, then ten inside it, and one under another key.
        for (let i = 0; i < 12; i += 1) {
          turns.push({
            conversationKey: key,
            role: i % 2 ? 'assistant' : 'user',
            content: (i < 2 ? 'old ' : 'turn ') + i + ' ไทย',
            createdAt: i < 2 ? 1000 + i : 3000 + i
          });
        }
        turns.push({ conversationKey: other, role: 'user', content: 'not yours', createdAt: 3020 });
        await withTransaction((tx) => AssistantConversation.insertTurns(turns, { tx }));
        // Two turns in the same second keep their insert order.
        await withTransaction((tx) =>
          AssistantConversation.insertTurns(
            [
              { conversationKey: key, role: 'user', content: 'same second a', createdAt: 3050 },
              { conversationKey: key, role: 'assistant', content: 'same second b', createdAt: 3050 }
            ],
            { tx }
          )
        );
        const recent = await withTransaction((tx) =>
          AssistantConversation.listRecent(key, { since: 2000, limit: 6 }, { tx })
        );
        assert.deepEqual(
          recent.map((row) => row.content),
          [
            'turn 8 ไทย',
            'turn 9 ไทย',
            'turn 10 ไทย',
            'turn 11 ไทย',
            'same second a',
            'same second b'
          ]
        );
        assert.deepEqual(
          recent.map((row) => row.role),
          ['user', 'assistant', 'user', 'assistant', 'user', 'assistant']
        );
        const windowed = await withTransaction((tx) =>
          AssistantConversation.listRecent(key, { since: 3011, limit: 6 }, { tx })
        );
        assert.deepEqual(
          windowed.map((row) => row.content),
          ['turn 11 ไทย', 'same second a', 'same second b']
        );
        // 2000 characters (Thai included) fit the column.
        const long = 'ข'.repeat(2000);
        await withTransaction((tx) =>
          AssistantConversation.insertTurns(
            [{ conversationKey: other, role: 'assistant', content: long, createdAt: 4000 }],
            { tx }
          )
        );
        const [{ content }] = await withTransaction((tx) =>
          AssistantConversation.listRecent(other, { since: 3999, limit: 1 }, { tx })
        );
        assert.equal(content, long);
        await assert.rejects(
          withTransaction((tx) =>
            AssistantConversation.listRecent(key, { since: 0, limit: 0 }, { tx })
          )
        );
      }
    );

    await t.test(
      'the event service runs a redelivered event once and saves its turns',
      async () => {
        const { createLineEventService } = fromMain('src/services/LineEventService');
        const { createProviderAdmission } = fromMain('src/config/providerAdmission');
        const { createProviderBreaker } = fromMain('src/services/ProviderBreaker');
        let release;
        const held = new Promise((resolve) => {
          release = resolve;
        });
        let runs = 0;
        const replies = [];
        const service = createLineEventService({
          pool,
          withTransaction,
          messaging: {
            reply: async ({ messages }) => {
              replies.push(messages);
              return { sentMessageIds: ['520000000000000001'] };
            },
            startLoading: async () => {}
          },
          assistant: {
            runTurn: async () => {
              runs += 1;
              await held;
              return { kind: 'text', text: 'ok', usage: {} };
            }
          },
          tickets: { createTicket: async () => ({ ticketId: 'T'.repeat(43) }) },
          read: {},
          breakers: {
            openai: createProviderBreaker({ withTransaction, provider: 'openai' }),
            'line-messaging': createProviderBreaker({ withTransaction, provider: 'line-messaging' })
          },
          admission: createProviderAdmission(8),
          config: {
            assistantDailyLimit: 10,
            replyDeadlineMs: 25000,
            liffAppUrl: 'https://liff.example.test/netzero/liff/'
          },
          logger: { log() {}, warn() {}, error() {} },
          hashId: (id) => 'h' + id.length
        });
        const event = {
          type: 'message',
          mode: 'active',
          webhookEventId: '01JEVENT00000000000000000C',
          timestamp: Date.now(),
          replyToken: 'reply-token',
          source: { type: 'group', groupId: GROUP, userId: USER_B },
          message: {
            id: '1',
            type: 'text',
            text: '@Zero Bot rice',
            mention: { mentionees: [{ index: 0, length: 9, type: 'user', isSelf: true }] }
          }
        };
        service.accept([event]);
        await new Promise((resolve) => setTimeout(resolve, 200));
        service.accept([{ ...event, deliveryContext: { isRedelivery: true } }]);
        await new Promise((resolve) => setTimeout(resolve, 100));
        release();
        await service.idle();
        assert.equal(runs, 1);
        assert.equal(replies.length, 1);
        assert.equal(replies[0][0].type, 'textV2');
        const key = `line:group:${GROUP}:${USER_B}`;
        const saved = await withTransaction((tx) =>
          AssistantConversation.listRecent(key, { since: 0, limit: 6 }, { tx })
        );
        assert.deepEqual(
          saved.map((row) => [row.role, row.content]),
          [
            ['user', 'rice'],
            ['assistant', 'ok']
          ]
        );
        const known = await withTransaction((tx) =>
          LineBotMessage.findExisting(['520000000000000001'], { tx })
        );
        assert.equal(known.size, 1);
      }
    );
  }
);
