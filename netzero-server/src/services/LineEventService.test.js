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
      liffAppUrl: 'https://liff.example.test/netzero/liff/'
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

test('more than 3 waiting messages get "Still answering your last message."', async () => {
  const { service, assistant, messaging } = setup();
  const first = deferred();
  assistant.runTurn.mockReturnValueOnce(first.promise);
  service.accept([textEvent()]);
  await flush();
  service.accept([textEvent(), textEvent(), textEvent(), textEvent()]);
  await flush();
  expect(replyTexts(messaging)).toEqual([['Still answering your last message.']]);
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
  expect(replyTexts(messaging)).toEqual([['I can read text messages only.']]);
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
  expect(replyTexts(messaging)).toEqual([['The assistant is busy right now. Please try again.']]);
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
    ['The assistant is busy right now. Please try again.'],
    ['The assistant is busy right now. Please try again.']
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
    text: 'The assistant is busy right now. Please try again.'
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
  expect(replyTexts(messaging)).toEqual([
    ['The assistant is busy right now. Please try again.', 'flex']
  ]);
});

test('sender limit replies "Please wait a few minutes" once per window', async () => {
  const { service, assistant, messaging, clock } = setup();
  for (let i = 0; i < 22; i += 1) {
    service.accept([textEvent({ at: clock.now() })]);
    await service.idle();
  }
  expect(assistant.runTurn).toHaveBeenCalledTimes(20);
  const waits = replyTexts(messaging).filter(([text]) => text.startsWith('Please wait'));
  expect(waits).toEqual([['Please wait a few minutes before asking again.']]);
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
      liffAppUrl: 'https://liff.example.test/netzero/liff/'
    }
  });
  for (const user of [USER_A, USER_B, 'U' + 'e'.repeat(32)]) {
    service.accept([textEvent({ user, at: clock.now() })]);
    await service.idle();
  }
  expect(assistant.runTurn).toHaveBeenCalledTimes(2);
  expect(replyTexts(messaging)[2][0]).toBe('The assistant is busy right now. Please try again.');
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
  expect(replyTexts(messaging)).toEqual([['The assistant is busy right now. Please try again.']]);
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
  expect(replyTexts(messaging)).toEqual([['The assistant is busy right now. Please try again.']]);
  expect(assistant.runTurn).not.toHaveBeenCalled();
});
