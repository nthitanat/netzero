const { createHash } = require('node:crypto');
const { createLineEventService, isAddressed } = require('./LineEventService');
const { createProviderAdmission } = require('../config/providerAdmission');
const { applicationError } = require('../errors/applicationError');

const USER_A = 'U' + 'a'.repeat(32);
const USER_B = 'U' + 'b'.repeat(32);
const GROUP = 'C' + 'c'.repeat(32);
const START = 1_800_000_000_000;
const SECRET_TEXT = 'my secret rice question';

const flush = async () => {
  for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function fakeClock(start = START) {
  let now = start;
  let sequence = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms) {
      sequence += 1;
      timers.set(sequence, { at: now + Math.max(0, ms), fn });
      return sequence;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    async advance(ms) {
      const target = now + ms;
      for (;;) {
        await flush();
        const due = [...timers]
          .filter(([, timer]) => timer.at <= target)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = target;
      await flush();
    }
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function fakeModels() {
  const events = new Set();
  const botMessages = new Map();
  const turns = [];
  return {
    events,
    botMessages,
    turns,
    models: {
      events: {
        insertIfNew: jest.fn(async (eventId, { tx, receivedAt }) => {
          expect(tx).toBe('tx');
          expect(Number.isSafeInteger(receivedAt)).toBe(true);
          if (events.has(eventId)) return false;
          events.add(eventId);
          return true;
        })
      },
      botMessages: {
        insertMany: jest.fn(async ({ messageIds, conversationKey, sentAt }, { tx }) => {
          expect(tx).toBe('tx');
          for (const id of messageIds) botMessages.set(id, { conversationKey, sentAt });
        }),
        findExisting: jest.fn(
          async (ids, { tx }) => (
            expect(tx).toBe('tx'),
            new Set(ids.filter((id) => botMessages.has(id)))
          )
        )
      },
      conversations: {
        listRecent: jest.fn(async () => []),
        insertTurns: jest.fn(async (rows, { tx }) => {
          expect(tx).toBe('tx');
          turns.push(...rows);
        })
      }
    }
  };
}

function setup(overrides = {}) {
  const clock = overrides.clock || fakeClock();
  const store = fakeModels();
  const logs = [];
  const logger = {
    log: (...args) => logs.push(['log', ...args]),
    warn: (...args) => logs.push(['warn', ...args]),
    error: (...args) => logs.push(['error', ...args])
  };
  let sentCount = 0;
  const messaging = {
    reply: jest.fn(async () => {
      sentCount += 1;
      return { sentMessageIds: [String(900000 + sentCount)] };
    }),
    push: jest.fn(),
    startLoading: jest.fn(async () => {})
  };
  const breaker = () => ({ permit: jest.fn(async () => ({ epoch: 0 })), record: jest.fn() });
  const breakers = { openai: breaker(), 'line-messaging': breaker() };
  const assistant = {
    runTurn: jest.fn(async ({ text }) => ({
      kind: 'text',
      text: 'answer to ' + text.length,
      usage: { inputTokens: 120, cachedInputTokens: 64, outputTokens: 30 }
    }))
  };
  const read = {
    readOwnName: jest.fn(async () => 'Somchai'),
    readOwnReservations: jest.fn(async () => [
      { reservationId: 1, productName: 'Jasmine rice', quantity: 2, status: 'pending' }
    ]),
    getProduct: jest.fn(async (productId) => ({
      productId,
      name: 'Jasmine rice',
      price: 50,
      stockQuantity: 3
    })),
    listCatalog: jest.fn(async () => [
      { productId: 7, name: 'Jasmine rice', price: 50, unit: 'kg', stockQuantity: 3 }
    ])
  };
  const tickets = {
    createTicket: jest.fn(async ({ productId }) => ({ ticketId: 'T'.repeat(42) + productId }))
  };
  const hashId = (id) => 'h' + createHash('sha256').update(id).digest('hex').slice(0, 12);
  const deps = {
    pool: {},
    withTransaction: jest.fn(async (fn) => fn('tx')),
    messaging,
    assistant,
    tickets,
    accounts: {},
    read,
    breakers,
    admission: createProviderAdmission(8),
    clock,
    hashId,
    models: store.models,
    config: {
      assistantDailyLimit: 2000,
      replyDeadlineMs: 25000,
      liffBase: 'https://liff.line.me/2000000000-AbCdEfGh'
    },
    logger,
    ...overrides
  };
  const service = createLineEventService(deps);
  return { service, clock, store, logs, messaging, breakers, assistant, read, tickets, hashId };
}

let counter = 0;
function textEvent({
  user = USER_A,
  group,
  room,
  text = 'hello',
  mention = false,
  quoted,
  type = 'text',
  at = START,
  id
} = {}) {
  counter += 1;
  const eventId = id || '01J' + String(counter).padStart(23, '0');
  let source = { type: 'user', userId: user };
  if (group) source = { type: 'group', groupId: group, userId: user };
  if (room) source = { type: 'room', roomId: room, userId: user };
  const message = { id: String(700000 + counter), type };
  if (type === 'text') message.text = mention ? '@Zero Bot ' + text : text;
  if (mention) {
    message.mention = { mentionees: [{ index: 0, length: 9, type: 'user', isSelf: true }] };
  }
  if (quoted) message.quotedMessageId = quoted;
  return {
    type: 'message',
    mode: 'active',
    webhookEventId: eventId,
    timestamp: at,
    replyToken: 'reply-token-' + counter,
    source,
    message,
    deliveryContext: { isRedelivery: false }
  };
}

const replyTexts = (messaging) =>
  messaging.reply.mock.calls.map(([{ messages }]) => messages.map((m) => m.text || m.type));

test('unaddressed group message makes no AI call', async () => {
  const { service, assistant, messaging, store } = setup();
  expect(service.accept([textEvent({ group: GROUP, text: 'just chatting' })])).toBeUndefined();
  service.accept([textEvent({ group: GROUP, quoted: '123456' })]);
  await service.idle();
  expect(assistant.runTurn).not.toHaveBeenCalled();
  expect(messaging.reply).not.toHaveBeenCalled();
  expect(store.events.size).toBe(0);
});

test('accept of an empty delivery does nothing', async () => {
  const { service, messaging, store } = setup();
  expect(service.accept([])).toBeUndefined();
  await service.idle();
  expect(messaging.reply).not.toHaveBeenCalled();
  expect(store.models.events.insertIfNew).not.toHaveBeenCalled();
});

test('isAddressed covers private chats, self mentions and replies to bot messages', () => {
  const ids = new Set(['555']);
  expect(isAddressed(textEvent(), { botMessageIds: ids })).toBe(true);
  expect(isAddressed(textEvent({ group: GROUP, mention: true }), { botMessageIds: ids })).toBe(
    true
  );
  expect(isAddressed(textEvent({ group: GROUP, quoted: '555' }), { botMessageIds: ids })).toBe(
    true
  );
  expect(isAddressed(textEvent({ group: GROUP, quoted: '556' }), { botMessageIds: ids })).toBe(
    false
  );
  expect(isAddressed(textEvent({ group: GROUP }), { botMessageIds: ids })).toBe(false);
  expect(isAddressed(textEvent({ room: 'R' + 'd'.repeat(32), mention: true }), {})).toBe(false);
});

test("reply to a bot message is answered in the sender's own conversation", async () => {
  const { service, assistant, messaging, store } = setup();
  service.accept([textEvent({ group: GROUP, user: USER_A, mention: true, text: 'rice?' })]);
  await service.idle();
  const [botId] = [...store.botMessages.keys()];
  expect(store.botMessages.get(botId).conversationKey).toBe(`line:group:${GROUP}:${USER_A}`);

  service.accept([textEvent({ group: GROUP, user: USER_B, quoted: botId, text: 'and beans?' })]);
  await service.idle();
  expect(assistant.runTurn).toHaveBeenCalledTimes(2);
  expect(assistant.runTurn.mock.calls[1][0].sender).toEqual({ lineUserId: USER_B, isGroup: true });
  expect(store.models.conversations.listRecent.mock.calls[1][0]).toBe(
    `line:group:${GROUP}:${USER_B}`
  );
  expect(store.turns.slice(2).map((turn) => turn.conversationKey)).toEqual([
    `line:group:${GROUP}:${USER_B}`,
    `line:group:${GROUP}:${USER_B}`
  ]);
  expect(messaging.reply).toHaveBeenCalledTimes(2);
});

test('every group reply starts with a mention of the asker', async () => {
  const { service, messaging, breakers } = setup();
  service.accept([textEvent({ group: GROUP, user: USER_A, mention: true })]);
  await service.idle();
  breakers.openai.permit.mockRejectedValue(applicationError('PROVIDER_UNAVAILABLE', 'down'));
  service.accept([textEvent({ group: GROUP, user: USER_B, mention: true })]);
  await service.idle();
  expect(messaging.reply).toHaveBeenCalledTimes(2);
  const asked = [USER_A, USER_B];
  messaging.reply.mock.calls.forEach(([{ messages }], index) => {
    expect(messages[0].type).toBe('textV2');
    expect(messages[0].text.startsWith('{user} ')).toBe(true);
    expect(messages[0].substitution.user.mentionee).toEqual({ type: 'user', userId: asked[index] });
  });
});

test('the bot mention is removed from the text sent to the AI', async () => {
  const { service, assistant } = setup();
  service.accept([textEvent({ group: GROUP, mention: true, text: 'rice please' })]);
  await service.idle();
  expect(assistant.runTurn.mock.calls[0][0].text).toBe('rice please');
});

test('two senders at once are answered in parallel', async () => {
  const { service, assistant, messaging } = setup();
  const first = deferred();
  const second = deferred();
  assistant.runTurn.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  service.accept([textEvent({ user: USER_A }), textEvent({ user: USER_B })]);
  await flush();
  expect(assistant.runTurn).toHaveBeenCalledTimes(2);
  second.resolve({ kind: 'text', text: 'b' });
  await flush();
  expect(messaging.reply).toHaveBeenCalledTimes(1);
  first.resolve({ kind: 'text', text: 'a' });
  await service.idle();
  expect(replyTexts(messaging)).toEqual([['b'], ['a']]);
});

test("one sender's messages stay in order", async () => {
  const { service, assistant, messaging } = setup();
  const first = deferred();
  assistant.runTurn
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({ kind: 'text', text: 'second' });
  service.accept([textEvent({ text: 'one' })]);
  service.accept([textEvent({ text: 'two' })]);
  await flush();
  expect(assistant.runTurn).toHaveBeenCalledTimes(1);
  first.resolve({ kind: 'text', text: 'first' });
  await service.idle();
  expect(assistant.runTurn).toHaveBeenCalledTimes(2);
  expect(replyTexts(messaging)).toEqual([['first'], ['second']]);
});

test('more than 3 waiting messages get "กำลังตอบข้อความก่อนหน้าอยู่ค่ะ"', async () => {
  const { service, assistant, messaging } = setup();
  const first = deferred();
  assistant.runTurn.mockReturnValueOnce(first.promise);
  service.accept([textEvent()]);
  await flush();
  service.accept([textEvent(), textEvent(), textEvent(), textEvent()]);
  await flush();
  expect(replyTexts(messaging)).toEqual([['กำลังตอบข้อความก่อนหน้าอยู่ค่ะ']]);
  first.resolve({ kind: 'text', text: 'done' });
  await service.idle();
  expect(assistant.runTurn).toHaveBeenCalledTimes(4);
});

test('redelivered event while in flight runs once', async () => {
  const { service, assistant, messaging } = setup();
  const first = deferred();
  assistant.runTurn.mockReturnValueOnce(first.promise);
  const event = textEvent();
  service.accept([event]);
  await flush();
  service.accept([{ ...event, deliveryContext: { isRedelivery: true } }]);
  await flush();
  first.resolve({ kind: 'text', text: 'once' });
  await service.idle();
  expect(assistant.runTurn).toHaveBeenCalledTimes(1);
  expect(messaging.reply).toHaveBeenCalledTimes(1);
});

test('old events are dropped', async () => {
  const { service, assistant, messaging, store } = setup();
  service.accept([textEvent({ at: START - 300001 }), textEvent({ at: START + 300001 })]);
  await service.idle();
  expect(assistant.runTurn).not.toHaveBeenCalled();
  expect(messaging.reply).not.toHaveBeenCalled();
  expect(store.models.events.insertIfNew).not.toHaveBeenCalled();
  service.accept([textEvent({ at: START - 299000 })]);
  await service.idle();
  expect(assistant.runTurn).toHaveBeenCalledTimes(1);
});

test('room sources and non-text group messages get nothing; private non-text gets a fixed text', async () => {
  const { service, assistant, messaging } = setup();
  service.accept([
    textEvent({ room: 'R' + 'd'.repeat(32), mention: true }),
    textEvent({ group: GROUP, type: 'sticker' }),
    textEvent({ type: 'image' })
  ]);
  await service.idle();
  expect(assistant.runTurn).not.toHaveBeenCalled();
  expect(replyTexts(messaging)).toEqual([['อ่านได้เฉพาะข้อความตัวอักษรค่ะ']]);
});

test('rejected background task leaves the process running', async () => {
  const rejections = [];
  const onRejection = (reason) => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  try {
    const { service, messaging, store, logs, assistant } = setup();
    store.models.events.insertIfNew.mockRejectedValueOnce(new Error(SECRET_TEXT));
    messaging.reply.mockRejectedValue(applicationError('PROVIDER_UNAVAILABLE', SECRET_TEXT));
    messaging.startLoading.mockRejectedValue(new Error(SECRET_TEXT));
    assistant.runTurn.mockRejectedValueOnce(Object.assign(new Error(SECRET_TEXT), { code: 42 }));
    expect(service.accept([textEvent(), textEvent({ user: USER_B })])).toBeUndefined();
    expect(service.accept([textEvent({ user: USER_B })])).toBeUndefined();
    await service.idle();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rejections).toEqual([]);
    expect(JSON.stringify(logs)).not.toContain(SECRET_TEXT);
    const failed = logs.filter(([, message]) => message === 'LINE event failed');
    expect(failed).toHaveLength(1);
    expect(Object.keys(failed[0][2]).sort()).toEqual(['code', 'correlationId']);
    expect(failed[0][2].code).toBe('LINE_EVENT_FAILED');
  } finally {
    process.off('unhandledRejection', onRejection);
  }
});

test('a failed reply is logged by code, dropped, and counted only when the provider is down', async () => {
  const { service, messaging, breakers, logs } = setup();
  messaging.reply
    .mockRejectedValueOnce(applicationError('PROVIDER_UNAVAILABLE', 'down'))
    .mockRejectedValueOnce(applicationError('AUTH_OVERLOADED', 'slow down'));
  service.accept([textEvent({ user: USER_A }), textEvent({ user: USER_B })]);
  await service.idle();
  const recorded = breakers['line-messaging'].record.mock.calls.map(([, failed]) => failed);
  expect(recorded.sort()).toEqual([false, true]);
  const dropped = logs.filter(([, message]) => message === 'LINE reply dropped');
  expect(dropped.map(([, , data]) => data.code).sort()).toEqual([
    'AUTH_OVERLOADED',
    'PROVIDER_UNAVAILABLE'
  ]);
});

test('late AI result is never sent', async () => {
  const { service, assistant, messaging, clock, logs, breakers } = setup();
  const slow = deferred();
  assistant.runTurn.mockReturnValueOnce(slow.promise);
  service.accept([textEvent({ text: 'slow question' })]);
  await clock.advance(19999);
  expect(messaging.reply).not.toHaveBeenCalled();
  await clock.advance(1);
  expect(replyTexts(messaging)).toEqual([['ขณะนี้ระบบไม่ว่าง กรุณาลองใหม่อีกครั้งค่ะ']]);
  slow.resolve({ kind: 'text', text: 'too late', usage: { inputTokens: 1 } });
  await clock.advance(60000);
  await service.idle();
  expect(messaging.reply).toHaveBeenCalledTimes(1);
  expect(logs.some(([, message]) => message === 'LINE late result dropped')).toBe(true);
  expect(breakers.openai.record).toHaveBeenCalledWith({ epoch: 0 }, false);
});

test('admission full gives the busy reply', async () => {
  const { service, assistant, messaging, clock } = setup({
    admission: createProviderAdmission(1)
  });
  const hold = deferred();
  assistant.runTurn.mockReturnValueOnce(hold.promise);
  service.accept([textEvent({ user: USER_A })]);
  await flush();
  service.accept([textEvent({ user: USER_B })]);
  await clock.advance(19000);
  expect(messaging.reply).not.toHaveBeenCalled();
  await clock.advance(1000);
  // A's held AI turn reaches its own cutoff too; B never got a slot.
  expect(replyTexts(messaging)).toEqual([
    ['ขณะนี้ระบบไม่ว่าง กรุณาลองใหม่อีกครั้งค่ะ'],
    ['ขณะนี้ระบบไม่ว่าง กรุณาลองใหม่อีกครั้งค่ะ']
  ]);
  const tokens = messaging.reply.mock.calls.map(([{ replyToken }]) => replyToken);
  expect(new Set(tokens).size).toBe(2);
  expect(assistant.runTurn).toHaveBeenCalledTimes(1);
  expect(assistant.runTurn.mock.calls[0][0].sender.lineUserId).toBe(USER_A);
  hold.resolve({ kind: 'text', text: 'a' });
  await clock.advance(1);
  await service.idle();
});

test('admission frees up within the window and the waiting message is answered', async () => {
  const { service, assistant, messaging, clock } = setup({
    admission: createProviderAdmission(1)
  });
  const hold = deferred();
  assistant.runTurn.mockReturnValueOnce(hold.promise);
  service.accept([textEvent({ user: USER_A }), textEvent({ user: USER_B })]);
  await clock.advance(1000);
  hold.resolve({ kind: 'text', text: 'a' });
  await clock.advance(500);
  await service.idle();
  expect(assistant.runTurn).toHaveBeenCalledTimes(2);
  expect(replyTexts(messaging)).toEqual([['a'], ['answer to 5']]);
});

test('breaker open sends the catalog without calling OpenAI', async () => {
  const { service, assistant, messaging, breakers, tickets } = setup();
  breakers.openai.permit.mockRejectedValue(applicationError('PROVIDER_UNAVAILABLE', 'open'));
  service.accept([textEvent()]);
  await service.idle();
  expect(assistant.runTurn).not.toHaveBeenCalled();
  const [{ messages }] = messaging.reply.mock.calls[0];
  expect(messages[0]).toEqual({
    type: 'text',
    text: 'ขณะนี้ระบบไม่ว่าง กรุณาลองใหม่อีกครั้งค่ะ'
  });
  expect(messages[1].type).toBe('flex');
  expect(messages[1].contents.type).toBe('carousel');
  expect(JSON.stringify(messages[1])).toContain('reserve?ticket=' + 'T'.repeat(42) + '7');
  expect(tickets.createTicket).toHaveBeenCalledWith({
    lineUserId: USER_A,
    productId: 7,
    quantity: 1
  });
  expect(breakers.openai.record).not.toHaveBeenCalled();
});

test('a missing assistant gives the busy reply and catalog', async () => {
  const { service, messaging } = setup({ assistant: undefined });
  service.accept([textEvent()]);
  await service.idle();
  expect(replyTexts(messaging)).toEqual([['ขณะนี้ระบบไม่ว่าง กรุณาลองใหม่อีกครั้งค่ะ', 'flex']]);
});

test('sender limit replies with the wait text once per window', async () => {
  const { service, assistant, messaging, clock } = setup();
  for (let i = 0; i < 22; i += 1) {
    service.accept([textEvent({ at: clock.now() })]);
    await service.idle();
  }
  expect(assistant.runTurn).toHaveBeenCalledTimes(20);
  const waits = replyTexts(messaging).filter(([text]) => text.startsWith('กรุณารอสักครู่'));
  expect(waits).toEqual([['กรุณารอสักครู่แล้วค่อยสอบถามใหม่นะคะ']]);
  await clock.advance(600001);
  service.accept([textEvent({ at: clock.now() })]);
  await service.idle();
  expect(assistant.runTurn).toHaveBeenCalledTimes(21);
});

test('group limit is 30 per 10 minutes across members', async () => {
  const { service, assistant } = setup();
  for (let i = 0; i < 31; i += 1) {
    const user = 'U' + String(i).padStart(32, '0');
    service.accept([textEvent({ group: GROUP, user, mention: true })]);
    await service.idle();
  }
  expect(assistant.runTurn).toHaveBeenCalledTimes(30);
});

test('daily cap stops AI calls until midnight in Bangkok', async () => {
  // 2027-01-15 16:59:59.000 UTC is 23:59:59 in Bangkok.
  const clock = fakeClock(Date.UTC(2027, 0, 15, 16, 59, 59));
  const { service, assistant, messaging } = setup({
    clock,
    config: {
      assistantDailyLimit: 2,
      replyDeadlineMs: 25000,
      liffBase: 'https://liff.line.me/2000000000-AbCdEfGh'
    }
  });
  for (const user of [USER_A, USER_B, 'U' + 'e'.repeat(32)]) {
    service.accept([textEvent({ user, at: clock.now() })]);
    await service.idle();
  }
  expect(assistant.runTurn).toHaveBeenCalledTimes(2);
  expect(replyTexts(messaging)[2][0]).toBe('ขณะนี้ระบบไม่ว่าง กรุณาลองใหม่อีกครั้งค่ะ');
  await clock.advance(1000);
  service.accept([textEvent({ at: clock.now() })]);
  await service.idle();
  expect(assistant.runTurn).toHaveBeenCalledTimes(3);
});

test('logs contain hashed LINE ids only', async () => {
  const { service, messaging, logs, hashId, assistant } = setup();
  messaging.reply.mockRejectedValueOnce(applicationError('PROVIDER_UNAVAILABLE', 'down'));
  const events = [];
  for (let i = 0; i < 31; i += 1) {
    events.push(textEvent({ group: GROUP, user: USER_A, mention: true, text: SECRET_TEXT }));
  }
  for (const event of events) {
    service.accept([event]);
    await service.idle();
  }
  assistant.runTurn.mockRejectedValueOnce(applicationError('PROVIDER_UNAVAILABLE', SECRET_TEXT));
  service.accept([textEvent({ user: USER_B, text: SECRET_TEXT })]);
  await service.idle();
  const written = JSON.stringify(logs);
  expect(written).toContain(hashId(USER_A));
  for (const secret of [USER_A, USER_B, GROUP, SECRET_TEXT, 'reply-token-', 'Somchai']) {
    expect(written).not.toContain(secret);
  }
  const usage = logs.find(([, message]) => message === 'LINE assistant usage');
  expect(usage[2]).toEqual(
    expect.objectContaining({ inputTokens: 120, cachedInputTokens: 64, outputTokens: 30 })
  );
});

test('history is limited to 6 turns within 30 minutes', async () => {
  const { service, assistant, store, clock } = setup();
  const rows = Array.from({ length: 9 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: 'turn ' + i,
    createdAt: Math.floor(START / 1000) - 60 + i
  }));
  store.models.conversations.listRecent.mockResolvedValue(rows);
  service.accept([textEvent({ text: 'x'.repeat(2500) })]);
  await service.idle();
  const [key, options, { tx }] = store.models.conversations.listRecent.mock.calls[0];
  expect(key).toBe('line:user:' + USER_A);
  expect(options).toEqual({ since: Math.floor(clock.now() / 1000) - 1800, limit: 6 });
  expect(tx).toBe('tx');
  const { history } = assistant.runTurn.mock.calls[0][0];
  expect(history).toEqual(rows.slice(-6).map(({ role, content }) => ({ role, content })));
  expect(store.turns.map((turn) => [turn.role, turn.content.length])).toEqual([
    ['user', 2000],
    ['assistant', 'answer to 2000'.length]
  ]);
});

test("a private chat's first turn shows loading and passes the person's name", async () => {
  const { service, assistant, messaging, read } = setup();
  service.accept([textEvent()]);
  await service.idle();
  expect(messaging.startLoading).toHaveBeenCalledWith({ chatId: USER_A, seconds: 20 });
  expect(read.readOwnName).toHaveBeenCalledWith(USER_A);
  expect(assistant.runTurn.mock.calls[0][0].sender).toEqual({
    lineUserId: USER_A,
    isGroup: false,
    name: 'Somchai'
  });
  expect(assistant.runTurn.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
});

// A pool with 2 connections and a queue of 16: an 19th outstanding transaction is refused.
function boundedDatabase(capacity = 18) {
  const state = { outstanding: 0, peak: 0, refused: 0 };
  const withTransaction = jest.fn(async (fn) => {
    if (state.outstanding >= capacity) {
      state.refused += 1;
      throw applicationError('SERVICE_BUSY', 'Database is temporarily busy');
    }
    state.outstanding += 1;
    state.peak = Math.max(state.peak, state.outstanding);
    try {
      await new Promise((resolve) => setImmediate(resolve));
      return await fn('tx');
    } finally {
      state.outstanding -= 1;
    }
  });
  const onDatabase = (fn) => withTransaction(() => fn());
  const breaker = () => ({
    permit: jest.fn(() => onDatabase(async () => ({ epoch: 0 }))),
    record: jest.fn(() => onDatabase(async () => {}))
  });
  return {
    state,
    withTransaction,
    breakers: { openai: breaker(), 'line-messaging': breaker() },
    tickets: {
      createTicket: jest.fn(({ productId }) =>
        onDatabase(async () => ({ ticketId: 'T'.repeat(42) + productId }))
      )
    }
  };
}

test('a burst of 20 senders never overruns the pool and everyone gets one reply', async () => {
  const rejections = [];
  const onRejection = (reason) => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  try {
    const database = boundedDatabase();
    const { service, messaging, assistant, read } = setup({
      withTransaction: database.withTransaction,
      breakers: database.breakers,
      tickets: database.tickets,
      admission: createProviderAdmission(20)
    });
    read.listCatalog.mockResolvedValue(
      Array.from({ length: 10 }, (_, i) => ({ productId: i + 1, name: 'P' + i, price: 1 }))
    );
    // Half the turns fail at the provider, so their busy replies create catalog tickets too.
    assistant.runTurn.mockImplementation(async ({ sender }) => {
      if (sender.lineUserId.endsWith('1')) throw applicationError('PROVIDER_UNAVAILABLE', 'down');
      return { kind: 'text', text: 'hi' };
    });
    const users = Array.from({ length: 20 }, (_, i) => 'U' + String(i).padStart(32, '0'));
    service.accept(users.map((user) => textEvent({ user })));
    await service.idle();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const repliesPerUser = new Map();
    for (const [{ replyToken }] of messaging.reply.mock.calls) {
      repliesPerUser.set(replyToken, (repliesPerUser.get(replyToken) || 0) + 1);
    }
    expect(repliesPerUser.size).toBe(20);
    expect([...repliesPerUser.values()].every((n) => n === 1)).toBe(true);
    expect(database.state.refused).toBe(0);
    expect(database.state.peak).toBeLessThanOrEqual(12);
    expect(rejections).toEqual([]);
  } finally {
    process.off('unhandledRejection', onRejection);
  }
});

test('the database semaphore never exceeds its limit and gives up at the signal', async () => {
  const { createSemaphore } = require('./LineEventRunner');
  const semaphore = createSemaphore(3);
  let running = 0;
  let peak = 0;
  const work = () =>
    semaphore.run(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setImmediate(resolve));
      running -= 1;
      return 'ok';
    });
  const results = await Promise.all(Array.from({ length: 30 }, work));
  expect(results.every((value) => value === 'ok')).toBe(true);
  expect(peak).toBe(3);
  expect(semaphore.active()).toBe(0);

  const hold = deferred();
  const held = [1, 2, 3].map(() => semaphore.run(() => hold.promise));
  const controller = new AbortController();
  const waiting = semaphore.run(async () => 'never', { signal: controller.signal });
  controller.abort(Object.assign(new Error('late'), { code: 'LINE_DEADLINE' }));
  await expect(waiting).rejects.toMatchObject({ code: 'LINE_DEADLINE' });
  hold.resolve('done');
  await Promise.all(held);
  expect(semaphore.active()).toBe(0);
  expect(semaphore.waiting()).toBe(0);
});

test('a busy database at dedupe gives one busy reply, and a redelivery adds none', async () => {
  const { service, messaging, store, assistant } = setup();
  store.models.events.insertIfNew.mockRejectedValueOnce(
    applicationError('SERVICE_BUSY', 'Database is temporarily busy')
  );
  const event = textEvent();
  service.accept([event]);
  await service.idle();
  expect(replyTexts(messaging)).toEqual([['ขณะนี้ระบบไม่ว่าง กรุณาลองใหม่อีกครั้งค่ะ']]);
  service.accept([{ ...event, deliveryContext: { isRedelivery: true } }]);
  await service.idle();
  expect(messaging.reply).toHaveBeenCalledTimes(1);
  expect(assistant.runTurn).not.toHaveBeenCalled();
});

test('a busy database while loading history gives the busy reply', async () => {
  const { service, messaging, store, assistant } = setup();
  store.models.conversations.listRecent.mockRejectedValueOnce(
    applicationError('DATABASE_TIMEOUT', 'Database operation timed out')
  );
  service.accept([textEvent()]);
  await service.idle();
  expect(replyTexts(messaging)).toEqual([['ขณะนี้ระบบไม่ว่าง กรุณาลองใหม่อีกครั้งค่ะ']]);
  expect(assistant.runTurn).not.toHaveBeenCalled();
});

// ---- Task 17: replies handled by code, and the connect notice ----

let postbackCounter = 0;
function postbackEvent({ user = USER_A, group, data = 'action=help', at = START } = {}) {
  postbackCounter += 1;
  const source = group
    ? { type: 'group', groupId: group, userId: user }
    : { type: 'user', userId: user };
  return {
    type: 'postback',
    mode: 'active',
    webhookEventId: '01P' + String(postbackCounter).padStart(23, '0'),
    timestamp: at,
    replyToken: 'postback-token-' + postbackCounter,
    source,
    postback: { data },
    deliveryContext: { isRedelivery: false }
  };
}

function followEvent({ user = USER_A, at = START } = {}) {
  postbackCounter += 1;
  return {
    type: 'follow',
    mode: 'active',
    webhookEventId: '01F' + String(postbackCounter).padStart(23, '0'),
    timestamp: at,
    replyToken: 'follow-token-' + postbackCounter,
    source: { type: 'user', userId: user },
    deliveryContext: { isRedelivery: false }
  };
}

const sentMessages = (messaging, index = 0) => messaging.reply.mock.calls[index][0].messages;
const flexUris = (message) =>
  JSON.stringify(message)
    .match(/"uri":"[^"]+"/g)
    ?.map((entry) => JSON.parse('{' + entry + '}').uri) || [];

test('rich-menu taps make no AI call', async () => {
  const { service, assistant, messaging, read } = setup();
  service.accept([
    postbackEvent({ data: 'action=catalog' }),
    postbackEvent({ data: 'action=my_reservations' }),
    postbackEvent({ data: 'action=link' }),
    postbackEvent({ data: 'action=help' }),
    followEvent()
  ]);
  await service.idle();
  expect(assistant.runTurn).not.toHaveBeenCalled();
  expect(messaging.reply).toHaveBeenCalledTimes(5);
  expect(read.listCatalog).toHaveBeenCalledTimes(1);
  expect(read.readOwnReservations).toHaveBeenCalledWith(USER_A);
  const byToken = new Map(
    messaging.reply.mock.calls.map(([{ replyToken, messages }]) => [replyToken, messages])
  );
  const help = [...byToken.values()].find((messages) => /แท็ก/.test(messages[0].text || ''));
  expect(help[0].text).toMatch(/ตอบกลับ/);
  const welcome = [...byToken.entries()].find(([token]) => token.startsWith('follow-token'))[1];
  expect(welcome[0].text).toMatch(/ระบบ AI/);
  expect(welcome[1].altText).toBe('เชื่อมต่อบัญชี');
  expect(welcome[1].contents.footer.contents[0].action.uri).toMatch(/#\/liff\/link$/);
});

test('unknown or malformed postbacks and unaddressed rooms get nothing', async () => {
  const { service, messaging, store } = setup();
  service.accept([
    postbackEvent({ data: 'action=drop_tables' }),
    postbackEvent({ data: '' }),
    postbackEvent({ data: 'x'.repeat(5000) }),
    { ...postbackEvent(), source: { type: 'room', roomId: 'R' + 'd'.repeat(32), userId: USER_A } }
  ]);
  await service.idle();
  expect(messaging.reply).not.toHaveBeenCalled();
  expect(store.models.events.insertIfNew).not.toHaveBeenCalled();
});

test('my_reservations postback in a group is ignored', async () => {
  const { service, messaging, read, store } = setup();
  service.accept([postbackEvent({ group: GROUP, data: 'action=my_reservations' })]);
  await service.idle();
  expect(messaging.reply).not.toHaveBeenCalled();
  expect(read.readOwnReservations).not.toHaveBeenCalled();
  expect(store.models.events.insertIfNew).not.toHaveBeenCalled();
});

test('unlinked sender gets the Link button', async () => {
  const { service, messaging, read } = setup();
  read.readOwnReservations.mockResolvedValueOnce(null);
  service.accept([postbackEvent({ data: 'action=my_reservations' })]);
  await service.idle();
  const [message] = sentMessages(messaging);
  expect(message.altText).toBe('เชื่อมต่อบัญชี');
  expect(flexUris(message)).toEqual(['https://liff.line.me/2000000000-AbCdEfGh#/liff/link']);

  read.readOwnReservations.mockResolvedValueOnce([]);
  service.accept([postbackEvent({ data: 'action=my_reservations' })]);
  await service.idle();
  expect(sentMessages(messaging, 1)[0]).toEqual({
    type: 'text',
    text: 'คุณยังไม่มีรายการจองค่ะ'
  });
  service.accept([postbackEvent({ data: 'action=my_reservations' })]);
  await service.idle();
  expect(sentMessages(messaging, 2)[0].altText).toBe('รายการจองของคุณ');
  expect(JSON.stringify(sentMessages(messaging, 2))).toContain('Jasmine rice x 2 (รอยืนยัน)');
});

test('catalog carousel buttons carry fresh tickets for the tapper', async () => {
  const { service, messaging, read, tickets } = setup();
  read.listCatalog.mockResolvedValue([
    { productId: 7, name: 'Jasmine rice', price: 50, stockQuantity: 3 },
    { productId: 8, name: 'Brown rice', price: 60, stockQuantity: 9 }
  ]);
  service.accept([postbackEvent({ user: USER_B, data: 'action=catalog' })]);
  await service.idle();
  expect(tickets.createTicket.mock.calls.map(([input]) => input)).toEqual([
    { lineUserId: USER_B, productId: 7, quantity: 1 },
    { lineUserId: USER_B, productId: 8, quantity: 1 }
  ]);
  const carousel = sentMessages(messaging).find((message) => message.type === 'flex');
  const uris = flexUris(carousel);
  expect(uris).toHaveLength(2);
  expect(uris[0]).toContain('ticket=' + 'T'.repeat(42) + '7');
  expect(uris[1]).toContain('ticket=' + 'T'.repeat(42) + '8');
  expect(JSON.stringify(sentMessages(messaging))).not.toContain(USER_B);
});

test('open_reservation makes a ticket and a one-product carousel', async () => {
  const { service, messaging, assistant, read, tickets } = setup();
  assistant.runTurn.mockResolvedValue({ kind: 'open_reservation', productId: 7, quantity: 500 });
  service.accept([textEvent({ text: 'reserve rice' })]);
  await service.idle();
  expect(read.getProduct).toHaveBeenCalledWith(7);
  expect(tickets.createTicket).toHaveBeenCalledWith({
    lineUserId: USER_A,
    productId: 7,
    quantity: 99
  });
  const carousel = sentMessages(messaging).find((message) => message.type === 'flex');
  expect(carousel.contents.contents).toHaveLength(1);
  expect(flexUris(carousel)[0]).toContain('ticket=' + 'T'.repeat(42) + '7');

  assistant.runTurn.mockResolvedValue({ kind: 'open_reservation', productId: 7, quantity: 0 });
  service.accept([textEvent({ text: 'reserve again' })]);
  await service.idle();
  expect(tickets.createTicket.mock.calls[1][0].quantity).toBe(1);
});

test('open_reservation for a missing or non-market product creates no ticket', async () => {
  const { service, messaging, assistant, read, tickets } = setup();
  const unavailable = [{ type: 'text', text: 'สินค้านี้ไม่เปิดให้จองค่ะ' }];
  read.getProduct.mockResolvedValueOnce(null);
  assistant.runTurn.mockResolvedValue({ kind: 'open_reservation', productId: 99, quantity: 2 });
  service.accept([textEvent()]);
  await service.idle();
  read.getProduct.mockResolvedValueOnce({ productId: 99, name: 'Course', type: 'course' });
  service.accept([textEvent()]);
  await service.idle();
  read.getProduct.mockRejectedValueOnce(applicationError('SERVICE_BUSY', 'busy'));
  service.accept([textEvent()]);
  await service.idle();
  expect(tickets.createTicket).not.toHaveBeenCalled();
  expect(sentMessages(messaging, 0)).toEqual(unavailable);
  expect(sentMessages(messaging, 1)).toEqual(unavailable);
  expect(sentMessages(messaging, 2)[0].text).toBe('ขออภัยค่ะ แสดงข้อมูลไม่ได้ กรุณาลองใหม่อีกครั้ง');
  for (const bad of [-1, 0, 1.5, '7', null]) {
    assistant.runTurn.mockResolvedValueOnce({ kind: 'open_reservation', productId: bad });
    service.accept([textEvent()]);
  }
  await service.idle();
  expect(tickets.createTicket).not.toHaveBeenCalled();
});

test('open_reservation for a price-on-request product creates no ticket and no button', async () => {
  const { service, messaging, assistant, read, tickets } = setup();
  read.getProduct.mockResolvedValueOnce({
    productId: 7,
    name: 'Handmade basket',
    price: null,
    priceOnRequest: true,
    stockQuantity: 3
  });
  assistant.runTurn.mockResolvedValue({ kind: 'open_reservation', productId: 7, quantity: 2 });
  service.accept([textEvent()]);
  await service.idle();
  expect(tickets.createTicket).not.toHaveBeenCalled();
  expect(sentMessages(messaging, 0)).toEqual([
    { type: 'text', text: 'สินค้านี้ต้องสอบถามราคา กรุณาติดต่อผู้ขายค่ะ' }
  ]);
});

test('catalog cards for a price-on-request product get no ticket and no Reserve button', async () => {
  const { service, messaging, read, tickets } = setup();
  read.listCatalog.mockResolvedValue([
    { productId: 7, name: 'Jasmine rice', price: 50, stockQuantity: 3 },
    { productId: 8, name: 'Basket', price: null, priceOnRequest: true, stockQuantity: 9 }
  ]);
  service.accept([postbackEvent({ user: USER_B, data: 'action=catalog' })]);
  await service.idle();
  expect(tickets.createTicket.mock.calls.map(([input]) => input.productId)).toEqual([7]);
  const carousel = sentMessages(messaging).find((message) => message.type === 'flex');
  expect(flexUris(carousel)).toHaveLength(1);
  expect(JSON.stringify(carousel)).toContain('สอบถามราคา');
});

test('createTicket is called only with validated input', async () => {
  const { service, read, tickets, logs } = setup();
  read.listCatalog.mockResolvedValue([
    { productId: 0, name: 'zero', price: 1 },
    { productId: 2.5, name: 'fraction', price: 1 },
    { productId: '3', name: 'string', price: 1 },
    { productId: 4, name: 'valid', price: 1 }
  ]);
  service.accept([postbackEvent({ data: 'action=catalog' })]);
  await service.idle();
  expect(tickets.createTicket.mock.calls.map(([input]) => input.productId)).toEqual([4]);

  tickets.createTicket.mockClear();
  read.listCatalog.mockResolvedValue([{ productId: 4, name: 'valid', price: 1 }]);
  service.accept([postbackEvent({ user: 'Unot-a-line-id', data: 'action=catalog' })]);
  await service.idle();
  expect(tickets.createTicket).not.toHaveBeenCalled();
  expect(JSON.stringify(logs)).not.toContain('not-a-line-id');
});

test('AI results my_reservations render a list, the Link button, or nothing in a group', async () => {
  const { service, messaging, assistant } = setup();
  assistant.runTurn.mockResolvedValueOnce({
    kind: 'my_reservations',
    reservations: [{ productName: 'Jasmine rice', quantity: 1, status: 'pending' }]
  });
  service.accept([textEvent({ text: 'my orders' })]);
  await service.idle();
  expect(sentMessages(messaging, 0)[0].altText).toBe('รายการจองของคุณ');
  assistant.runTurn.mockResolvedValueOnce({ kind: 'my_reservations', reservations: null });
  service.accept([textEvent({ text: 'my orders' })]);
  await service.idle();
  expect(sentMessages(messaging, 1)[0].altText).toBe('เชื่อมต่อบัญชี');
  assistant.runTurn.mockResolvedValueOnce({ kind: 'my_reservations', reservations: [] });
  service.accept([textEvent({ group: GROUP, mention: true, text: 'my orders' })]);
  await service.idle();
  expect(JSON.stringify(sentMessages(messaging, 2))).not.toContain('รายการจองของคุณ');
});

test('code replies are limited per sender and send nothing over the quota', async () => {
  const { service, messaging, read } = setup();
  const burst = Array.from({ length: 25 }, () => postbackEvent({ data: 'action=help' }));
  service.accept(burst);
  await service.idle();
  expect(messaging.reply).toHaveBeenCalledTimes(20);
  // Another sender is not affected, and neither is a real question from the limited one.
  service.accept([postbackEvent({ user: USER_B, data: 'action=help' })]);
  await service.idle();
  expect(messaging.reply).toHaveBeenCalledTimes(21);
  service.accept([postbackEvent({ data: 'action=catalog' })]);
  await service.idle();
  expect(read.listCatalog).not.toHaveBeenCalled();
});

test('other quota-exempt replies share the per-sender reply quota', async () => {
  const { service, messaging } = setup();
  service.accept(Array.from({ length: 30 }, () => textEvent({ type: 'image' })));
  await service.idle();
  expect(messaging.reply).toHaveBeenCalledTimes(20);
  messaging.reply.mockClear();
  service.accept(Array.from({ length: 30 }, () => textEvent({ user: USER_B, text: '' })));
  await service.idle();
  expect(messaging.reply).toHaveBeenCalledTimes(20);
});

test('follow replies are deduplicated by event id', async () => {
  const { service, messaging } = setup();
  const event = followEvent();
  service.accept([event, { ...event, deliveryContext: { isRedelivery: true } }]);
  await service.idle();
  expect(messaging.reply).toHaveBeenCalledTimes(1);
});

describe('connect notice', () => {
  const notice = {
    lineUserId: USER_A,
    undoId: 'undo-id-secret-value',
    maskedAccount: 's***@x.com'
  };

  test('pushes the undo notice through the line-messaging breaker', async () => {
    const { service, messaging, breakers, logs } = setup();
    await expect(service.notifier.connected(notice)).resolves.toBeUndefined();
    expect(messaging.push).toHaveBeenCalledTimes(1);
    const [{ to, messages }] = messaging.push.mock.calls[0];
    expect(to).toBe(USER_A);
    expect(flexUris(messages[0])).toEqual([
      'https://liff.line.me/2000000000-AbCdEfGh#/liff/undo?change=undo-id-secret-value'
    ]);
    expect(breakers['line-messaging'].permit).toHaveBeenCalledTimes(1);
    expect(breakers['line-messaging'].record).toHaveBeenCalledWith({ epoch: 0 }, false);
    expect(JSON.stringify(logs)).not.toContain(USER_A);
    expect(JSON.stringify(logs)).not.toContain('undo-id-secret-value');
  });

  test('push failure on connect is logged and swallowed', async () => {
    const { service, messaging, breakers, logs } = setup();
    messaging.push.mockRejectedValue(applicationError('PROVIDER_UNAVAILABLE', USER_A));
    await expect(service.notifier.connected(notice)).resolves.toBeUndefined();
    await flush();
    expect(breakers['line-messaging'].record).toHaveBeenCalledWith({ epoch: 0 }, true);
    const warned = logs.filter(([level]) => level === 'warn');
    expect(warned).toHaveLength(1);
    expect(warned[0][2]).toEqual({ code: 'PROVIDER_UNAVAILABLE', user: expect.any(String) });
  });

  test('an open breaker or bad input is swallowed without raw ids', async () => {
    const { service, messaging, breakers, logs } = setup();
    breakers['line-messaging'].permit.mockRejectedValueOnce(
      applicationError('PROVIDER_UNAVAILABLE', 'open')
    );
    await service.notifier.connected(notice);
    await service.notifier.connected({ ...notice, lineUserId: 'not-an-id' });
    await service.notifier.connected({ ...notice, undoId: 42 });
    await service.notifier.connected(undefined);
    expect(messaging.push).not.toHaveBeenCalled();
    const text = JSON.stringify(logs);
    expect(text).not.toContain(USER_A);
    expect(text).not.toContain('undo-id-secret-value');
    expect(text).not.toContain('not-an-id');
  });
});

test('the database-busy reply at dedupe is metered per sender', async () => {
  const { service, messaging, store, assistant } = setup();
  store.models.events.insertIfNew.mockRejectedValue(
    applicationError('SERVICE_BUSY', 'Database is temporarily busy')
  );
  const busy = [['ขณะนี้ระบบไม่ว่าง กรุณาลองใหม่อีกครั้งค่ะ']];
  for (let i = 0; i < 25; i += 1) {
    service.accept([textEvent()]); // one at a time, so none waits behind another
    await service.idle();
  }
  expect(messaging.reply).toHaveBeenCalledTimes(20);
  expect(replyTexts(messaging).every((texts) => texts[0] === busy[0][0])).toBe(true);
  // A second sender is unaffected; the first sender's postback shares the exhausted quota.
  service.accept([textEvent({ user: USER_B }), postbackEvent({ data: 'action=help' })]);
  await service.idle();
  expect(messaging.reply).toHaveBeenCalledTimes(21);
  expect(messaging.reply.mock.calls[20][0].replyToken).toMatch(/^reply-token-/);
  expect(assistant.runTurn).not.toHaveBeenCalled();
});

// ---- Final review: main-pool reads of the pipeline are capped ----

// The website's main pool: 10 connections, queue 60. Each pipeline read holds one connection
// until the test releases it; the count shows what is left for website requests.
function fakeMainPool({ connections = 10 } = {}) {
  const state = { outstanding: 0, peak: 0, calls: 0 };
  const holds = [];
  async function hold(value) {
    state.calls += 1;
    state.outstanding += 1;
    state.peak = Math.max(state.peak, state.outstanding);
    if (state.outstanding > connections) throw new Error('main pool exhausted');
    const gate = deferred();
    holds.push(gate);
    try {
      await gate.promise;
      return value;
    } finally {
      state.outstanding -= 1;
    }
  }
  const releaseAll = async () => {
    while (holds.length) {
      holds.shift().resolve();
      await flush();
    }
  };
  return { state, hold, releaseAll, connections };
}

const userId = (i) => 'U' + i.toString(16).padStart(32, '0');
const CATALOG = [{ productId: 7, name: 'Jasmine rice', price: 50, stockQuantity: 3 }];

test('20 concurrent catalog taps never hold more than 3 main-pool reads', async () => {
  const pool = fakeMainPool();
  const { service, messaging, read } = setup();
  read.listCatalog.mockImplementation(() => pool.hold(CATALOG));
  service.accept(
    Array.from({ length: 20 }, (_, i) => postbackEvent({ user: userId(i), data: 'action=catalog' }))
  );
  await flush();
  expect(pool.state.outstanding).toBe(3);
  await pool.releaseAll();
  await service.idle();
  expect(pool.state.calls).toBe(20);
  expect(pool.state.peak).toBe(3);
  expect(pool.connections - pool.state.peak).toBeGreaterThanOrEqual(7);
  expect(messaging.reply).toHaveBeenCalledTimes(20);
});

test('the busy catalog, own reservations, names and AI tool reads share the same cap', async () => {
  const pool = fakeMainPool();
  const { service, read, assistant } = setup({ admission: createProviderAdmission(20) });
  read.listCatalog.mockImplementation(() => pool.hold(CATALOG));
  read.readOwnReservations.mockImplementation(() => pool.hold([]));
  read.readOwnName.mockImplementation(() => pool.hold('Somchai'));
  assistant.runTurn.mockImplementation(async ({ read: turnRead }) => {
    await turnRead.searchProducts('rice');
    return { kind: 'text', text: 'hi' };
  });
  read.searchProducts = jest.fn(() => pool.hold([]));
  service.accept([
    ...Array.from({ length: 5 }, (_, i) => textEvent({ user: userId(100 + i), text: 'rice?' })),
    ...Array.from({ length: 5 }, (_, i) =>
      postbackEvent({ user: userId(200 + i), data: 'action=my_reservations' })
    ),
    ...Array.from({ length: 5 }, (_, i) =>
      postbackEvent({ user: userId(300 + i), data: 'action=catalog' })
    )
  ]);
  for (let round = 0; round < 40 && pool.state.calls < 20; round += 1) {
    await flush();
    expect(pool.state.outstanding).toBeLessThanOrEqual(3);
    await pool.releaseAll();
  }
  await service.idle();
  expect(read.searchProducts).toHaveBeenCalledTimes(5);
  expect(read.readOwnName).toHaveBeenCalledTimes(5);
  expect(pool.state.peak).toBeLessThanOrEqual(3);
});

test('a read still waiting at the deadline gives up and nothing is sent late', async () => {
  const pool = fakeMainPool();
  const { service, messaging, read, clock } = setup();
  read.listCatalog.mockImplementation(() => pool.hold(CATALOG));
  service.accept(
    Array.from({ length: 6 }, (_, i) => postbackEvent({ user: userId(i), data: 'action=catalog' }))
  );
  await flush();
  expect(pool.state.calls).toBe(3);
  await clock.advance(25000);
  await pool.releaseAll();
  await service.idle();
  // The three waiting reads never reached the pool; no reply is sent after the deadline.
  expect(pool.state.calls).toBe(3);
  expect(messaging.reply).not.toHaveBeenCalled();
});

test('every fixed text is Thai and names no brand', () => {
  const { TEXT } = require('./LineEventReplies');
  for (const text of Object.values(TEXT)) {
    expect(text).toMatch(/[\u0e00-\u0e7f]/);
    // "AI" is the only Latin word a customer may see in a fixed text.
    expect(text.replace(/\bAI\b/g, '')).not.toMatch(/[A-Za-z]/);
  }
});
