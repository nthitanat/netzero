const { randomUUID } = require('node:crypto');
const LineWebhookEvent = require('../models/LineWebhookEvent');
const LineBotMessage = require('../models/LineBotMessage');
const AssistantConversation = require('../models/AssistantConversation');
const { createKeyedQuota } = require('../config/keyedQuota');
const { capText, conversationKey } = require('../utils/lineText');
const { readLineEvent, isAddressed } = require('./LineEventInput');
const { createLineReplies, TEXT } = require('./LineEventReplies');
const { createLineConnectNotifier } = require('./LineConnectNotifier');
const {
  SYSTEM_CLOCK,
  seconds,
  safeCode,
  deadlineError,
  createSafeLog,
  createRecorder,
  createDailyCounter,
  untilAborted,
  sleep,
  createSemaphore,
  createLimitedReads,
  createBackgroundRunner
} = require('./LineEventRunner');

// LINE webhook events (design 6.5, 6.11, 7.3): routing, deduplication, per-conversation order,
// limits and the isolated background run of each AI turn. Helpers: LineEventInput (event checks),
// LineEventRunner (background runner, daily cap) and LineEventReplies (sending and rendering).
const MAX_WAITING = 3; // per conversation key, besides the one running
const MAX_TASKS = 256; // all background tasks; more are dropped so memory stays bounded
const ADMISSION_STEP_MS = 500;
const REPLY_MARGIN_MS = 5000; // the AI must finish this long before the reply deadline
const HISTORY_TURNS = 6;
const HISTORY_WINDOW_S = 30 * 60;
const TURN_CHARS = 2000;
const NAME_CHARS = 40;
const LOADING_SECONDS = 20;
const TEN_MINUTES_MS = 10 * 60 * 1000;
// Concurrent database operations of this pipeline (event ids, bot ids, turns, breaker rows,
// tickets). The assistant pool holds 2 connections plus a queue of 16 (18 in all); 12 leaves 6
// for the pool's other users (LIFF ticket checks and the line-login breaker), so a webhook burst
// waits here instead of overrunning the pool's queue.
const DATABASE_SLOTS = 12;
// Concurrent reads of this pipeline on the website's main pool (the catalog, products, the
// person's own reservations and name, and the AI's tool reads), which run through the module
// services. That pool has 10 connections and a queue of 60 shared with every website request; 3
// leaves 7 connections free even during a webhook burst, and the rest wait here, giving up at
// the event's deadline, instead of in the pool's queue.
const MAIN_POOL_READS = 3;
const DATABASE_BUSY = new Set(['SERVICE_BUSY', 'DATABASE_TIMEOUT']);
const BUSY_REPLIED_MAX = 1000;
const BUSY_REPLIED_MS = 10 * 60 * 1000; // longer than the 300 s event age limit
const DEFAULT_MODELS = Object.freeze({
  events: LineWebhookEvent,
  botMessages: LineBotMessage,
  conversations: AssistantConversation
});
const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);

function createLineEventService({
  withTransaction,
  messaging,
  assistant,
  tickets,
  read,
  breakers,
  admission,
  quotas,
  clock = SYSTEM_CLOCK,
  config,
  logger = console,
  hashId,
  models = DEFAULT_MODELS,
  databaseSlots = DATABASE_SLOTS,
  mainPoolReads = MAIN_POOL_READS
}) {
  const { replyDeadlineMs, assistantDailyLimit, liffBase } = config;
  const limits = quotas || {
    sender: createKeyedQuota({ limit: 20, windowMs: TEN_MINUTES_MS, clock: clock.now }),
    group: createKeyedQuota({ limit: 30, windowMs: TEN_MINUTES_MS, clock: clock.now }),
    notice: createKeyedQuota({ limit: 1, windowMs: TEN_MINUTES_MS, clock: clock.now })
  };
  // Replies that skip the message quotas (the fixed texts, rich-menu taps, the welcome) still
  // count here, so one sender cannot drive unlimited bot replies.
  const replyQuota =
    limits.reply || createKeyedQuota({ limit: 20, windowMs: TEN_MINUTES_MS, clock: clock.now });
  const takeDaily = createDailyCounter(assistantDailyLimit, clock.now);
  const queues = new Map();
  const log = createSafeLog(logger);
  const recordSafely = createRecorder(log);
  // Every database call of the pipeline takes a slot first, including the breakers' and the
  // ticket service's own transactions.
  const database = createSemaphore(databaseSlots);
  const onDatabase = (operation, signal) => database.run(operation, { signal });
  const inTransaction = (work, signal) => onDatabase(() => withTransaction(work), signal);
  const limitedBreakers = Object.fromEntries(
    Object.entries(breakers || {}).map(([name, breaker]) => [
      name,
      {
        permit: () => onDatabase(() => breaker.permit()),
        record: (ticket, failed) => onDatabase(() => breaker.record(ticket, failed))
      }
    ])
  );
  // Every main-pool read of the pipeline goes through `reads(signal)`.
  const reads = createLimitedReads(read, createSemaphore(mainPoolReads));
  const limitedTickets = {
    createTicket: (input) => onDatabase(() => tickets.createTicket(input))
  };
  // Events that already got a busy reply because the database was busy at dedupe: a later
  // redelivery of the same id is dropped, so nobody is answered twice.
  const busyReplied = new Map();
  const runner = createBackgroundRunner({ clock, log, deadlineMs: replyDeadlineMs });
  const { runInBackground } = runner;
  const { send, sendBusy, render, forAction } = createLineReplies({
    messaging,
    breakers: limitedBreakers,
    tickets: limitedTickets,
    reads,
    withTransaction: (work) => inTransaction(work),
    models,
    clock,
    liffBase,
    log,
    recordSafely
  });
  const userHash = (lineUserId) => {
    try {
      return hashId(lineUserId);
    } catch {
      return 'unavailable';
    }
  };
  // The connect notice (Task 9's notifier): its push runs under the same breaker and database
  // slots as every other reply.
  const notifier = createLineConnectNotifier({
    messaging,
    breaker: limitedBreakers['line-messaging'],
    liffBase,
    log,
    recordSafely,
    hashId
  });

  // A reply outside the message quotas: over the sender's reply quota nothing is sent.
  async function sendUnmetered(item, signal, messages) {
    if (!replyQuota.take(item.userId)) return false;
    return send(item, signal, messages);
  }

  // Synchronous and quick: checks each event, then queues it behind earlier messages of the same
  // conversation. Nothing here is awaited, and it never rejects.
  function accept(events) {
    if (!Array.isArray(events) || events.length === 0) return;
    const acceptedAt = clock.now();
    for (const event of events) {
      try {
        const item = readLineEvent(event, acceptedAt);
        if (item) schedule({ ...item, acceptedAt });
      } catch (error) {
        log('warn', 'LINE event failed', { correlationId: randomUUID(), code: safeCode(error) });
      }
    }
  }

  function schedule(item) {
    if (runner.size() >= MAX_TASKS) {
      log('warn', 'LINE event dropped', { code: 'SERVICE_BUSY' });
      return;
    }
    const context = {
      ...item,
      key: conversationKey({
        sourceType: item.sourceType,
        groupId: item.groupId,
        userId: item.userId
      }),
      deadlineAt: item.acceptedAt + replyDeadlineMs,
      cutoffAt: item.acceptedAt + replyDeadlineMs - REPLY_MARGIN_MS
    };
    if (item.kind !== 'message') {
      // A follow or a rich-menu tap needs no AI and no order: it never waits behind, or blocks,
      // the person's conversation. The reply quota bounds how many are answered.
      runInBackground((signal, correlationId) => handle({ ...context, correlationId }, signal));
      return;
    }
    let queue = queues.get(context.key);
    if (!queue) {
      queue = { tail: Promise.resolve(), waiting: 0 };
      queues.set(context.key, queue);
    }
    if (queue.waiting >= MAX_WAITING) {
      // Only a message known to be for the bot hears about it; a quoted one is not checked yet.
      if (context.addressed) {
        runInBackground((signal, correlationId) =>
          sendUnmetered({ ...context, correlationId }, signal, [TEXT.stillAnswering])
        );
      }
      return;
    }
    queue.waiting += 1;
    const previous = queue.tail;
    const run = runInBackground(async (signal, correlationId) => {
      await previous;
      queue.waiting -= 1;
      await handle({ ...context, correlationId }, signal);
    });
    queue.tail = run;
    run.then(() => {
      if (queues.get(context.key) === queue && queue.tail === run) queues.delete(context.key);
    });
  }

  async function handle(item, signal) {
    if (signal.aborted || busyReplied.has(item.eventId)) return;
    if (!item.addressed) {
      // While this fails nobody knows whether the bot was addressed, so nothing is sent.
      const known = await inTransaction(
        (tx) => models.botMessages.findExisting([item.quotedMessageId], { tx }),
        signal
      );
      if (!isAddressed(item.event, { botMessageIds: known })) return;
    }
    let fresh;
    try {
      fresh = await inTransaction(
        (tx) => models.events.insertIfNew(item.eventId, { tx, receivedAt: seconds(clock.now()) }),
        signal
      );
    } catch (error) {
      return sendDatabaseBusy(item, signal, error, { atDedupe: true });
    }
    if (!fresh) return;
    if (item.kind !== 'message') return handleCodeEvent(item, signal);
    if (item.messageType !== 'text') {
      if (!item.isGroup) await sendUnmetered(item, signal, [TEXT.textOnly]);
      return;
    }
    if (!item.text) return void (await sendUnmetered(item, signal, [TEXT.empty]));
    if (!takeQuota(item)) return void (await sendLimited(item, signal));
    if (!assistant || typeof assistant.runTurn !== 'function' || !takeDaily()) {
      return void (await sendBusy(item, signal, { catalog: true }));
    }
    if (clock.now() >= item.cutoffAt) return void (await sendBusy(item, signal));
    await answer(item, signal);
  }

  // A follow or a rich-menu tap: answered by code with no AI call. The reply quota is taken
  // first, so a flood costs no ticket or read.
  async function handleCodeEvent(item, signal) {
    if (!replyQuota.take(item.userId)) return;
    const messages = await forAction(item, signal);
    if (messages) await send(item, signal, messages);
  }

  // A busy database (pool queue full or timed out) gets the fixed busy reply once, with the
  // reply token; any other failure is rethrown to the background runner's log.
  async function sendDatabaseBusy(item, signal, error, { atDedupe = false } = {}) {
    if (!DATABASE_BUSY.has(error?.code)) throw error;
    // The id was not recorded, so remember it here: a redelivery would otherwise run again.
    if (atDedupe) rememberBusyReply(item.eventId);
    log('warn', 'LINE database busy', { correlationId: item.correlationId, code: error.code });
    // At dedupe no message quota was taken yet, so the reply quota bounds these replies.
    if (atDedupe && !replyQuota.take(item.userId)) return;
    await sendBusy(item, signal);
  }

  function rememberBusyReply(eventId) {
    const now = clock.now();
    for (const [id, at] of busyReplied) {
      if (at > now - BUSY_REPLIED_MS && busyReplied.size < BUSY_REPLIED_MAX) break;
      busyReplied.delete(id);
    }
    busyReplied.set(eventId, now);
  }

  function takeQuota(item) {
    const senderOk = limits.sender.take(item.userId);
    const groupOk = !item.isGroup || limits.group.take(item.groupId);
    return senderOk && groupOk;
  }

  async function sendLimited(item, signal) {
    log('warn', 'LINE message limited', {
      correlationId: item.correlationId,
      user: userHash(item.userId)
    });
    const noticeKey = item.isGroup ? 'group:' + item.groupId : 'user:' + item.userId;
    if (limits.notice.take(noticeKey)) await send(item, signal, [TEXT.wait]);
  }

  async function answer(item, signal) {
    const text = capText(item.text, TURN_CHARS);
    let history;
    try {
      history = await loadHistory(item.key, signal);
    } catch (error) {
      return sendDatabaseBusy(item, signal, error);
    }
    const sender = { lineUserId: item.userId, isGroup: item.isGroup };
    if (!item.isGroup) {
      startLoading(item);
      if (history.length === 0) {
        const name = await readName(item, signal);
        if (name) sender.name = name;
      }
    }
    const outcome = await runAssistant(item, signal, { text, history, sender });
    if (outcome.busy) return sendBusy(item, signal, { catalog: outcome.catalog });
    const { result } = outcome;
    logUsage(item, result?.usage);
    const messages = await render(item, result, signal);
    if (await send(item, signal, messages)) await saveTurns(item, text, result);
  }

  async function loadHistory(key, signal) {
    const since = seconds(clock.now()) - HISTORY_WINDOW_S;
    const rows = await inTransaction(
      (tx) => models.conversations.listRecent(key, { since, limit: HISTORY_TURNS }, { tx }),
      signal
    );
    return (Array.isArray(rows) ? rows : [])
      .slice(-HISTORY_TURNS)
      .map(({ role, content }) => ({ role, content }));
  }

  async function readName(item, signal) {
    try {
      const name = await reads(signal).readOwnName?.(item.userId);
      return typeof name === 'string' && name ? capText(name, NAME_CHARS) : null;
    } catch (error) {
      log('warn', 'LINE name lookup failed', {
        correlationId: item.correlationId,
        code: safeCode(error)
      });
      return null;
    }
  }

  function startLoading(item) {
    Promise.resolve()
      .then(() => messaging.startLoading({ chatId: item.userId, seconds: LOADING_SECONDS }))
      .catch((error) =>
        log('warn', 'LINE loading failed', {
          correlationId: item.correlationId,
          code: safeCode(error)
        })
      );
  }

  // One AI turn under the openai breaker and the admission cap. Over the cap it waits in 500 ms
  // steps until the cutoff (deadline − 5 s); a result after the cutoff is dropped, never sent.
  async function runAssistant(item, signal, input) {
    const ai = new AbortController();
    const stop = () => ai.abort(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    const cutoff = clock.setTimeout(
      () => ai.abort(deadlineError('cutoff')),
      Math.max(0, item.cutoffAt - clock.now())
    );
    try {
      for (;;) {
        let admitted = false;
        let breakerOpen = false;
        try {
          const result = await admission(
            async () => {
              admitted = true;
              let ticket;
              try {
                ticket = await limitedBreakers.openai.permit();
              } catch (error) {
                breakerOpen = true;
                throw error;
              }
              const run = Promise.resolve().then(() =>
                assistant.runTurn({ ...input, signal: ai.signal, read: reads(ai.signal) })
              );
              observeRun(item, run, ticket, ai.signal);
              return untilAborted(run, ai.signal);
            },
            { signal: ai.signal }
          );
          return { result };
        } catch (error) {
          if (breakerOpen) return { busy: true, catalog: true };
          if (ai.signal.aborted) return { busy: true };
          if (!admitted && error?.code === 'SERVICE_BUSY') {
            if (clock.now() + ADMISSION_STEP_MS > item.cutoffAt) return { busy: true };
            await sleep(clock, ADMISSION_STEP_MS, ai.signal);
            continue;
          }
          log('warn', 'LINE assistant failed', {
            correlationId: item.correlationId,
            code: safeCode(error)
          });
          return { busy: true, catalog: true };
        }
      }
    } finally {
      clock.clearTimeout(cutoff);
      signal.removeEventListener('abort', stop);
    }
  }

  // The breaker learns the run's real outcome even after the cutoff; a late result is logged and
  // dropped, never sent.
  function observeRun(item, run, ticket, aiSignal) {
    run.then(
      () => {
        recordSafely(limitedBreakers.openai, ticket, null);
        if (aiSignal.aborted) {
          log('warn', 'LINE late result dropped', {
            correlationId: item.correlationId,
            user: userHash(item.userId)
          });
        }
      },
      (error) => recordSafely(limitedBreakers.openai, ticket, error)
    );
  }

  function logUsage(item, usage) {
    log('log', 'LINE assistant usage', {
      correlationId: item.correlationId,
      inputTokens: count(usage?.inputTokens),
      cachedInputTokens: count(usage?.cachedInputTokens),
      outputTokens: count(usage?.outputTokens)
    });
  }

  async function saveTurns(item, text, result) {
    let reply = `[${String(result?.kind || 'reply').slice(0, 30)}]`;
    if (result?.kind === 'text' && typeof result.text === 'string') reply = result.text;
    const createdAt = seconds(clock.now());
    const turns = [
      { role: 'user', content: text },
      { role: 'assistant', content: capText(reply, TURN_CHARS) }
    ].map((turn) => ({ ...turn, conversationKey: item.key, createdAt }));
    try {
      await inTransaction((tx) => models.conversations.insertTurns(turns, { tx }));
    } catch (error) {
      log('warn', 'LINE history save failed', {
        correlationId: item.correlationId,
        code: safeCode(error)
      });
    }
  }

  // `onDatabase` lets the runtime's cleanup share this pipeline's database slots.
  return Object.freeze({
    accept,
    isAddressed,
    runInBackground,
    idle: runner.idle,
    notifier,
    onDatabase
  });
}

module.exports = { createLineEventService, isAddressed };
