const { randomUUID } = require('node:crypto');
const LineWebhookEvent = require('../models/LineWebhookEvent');
const LineBotMessage = require('../models/LineBotMessage');
const AssistantConversation = require('../models/AssistantConversation');
const { createKeyedQuota } = require('../config/keyedQuota');
const { capText, conversationKey } = require('../utils/lineText');
const { readLineEvent, isAddressed } = require('./LineEventInput');
const { createLineReplies, TEXT } = require('./LineEventReplies');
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
  models = DEFAULT_MODELS
}) {
  const { replyDeadlineMs, assistantDailyLimit, liffAppUrl } = config;
  const limits = quotas || {
    sender: createKeyedQuota({ limit: 20, windowMs: TEN_MINUTES_MS, clock: clock.now }),
    group: createKeyedQuota({ limit: 30, windowMs: TEN_MINUTES_MS, clock: clock.now }),
    notice: createKeyedQuota({ limit: 1, windowMs: TEN_MINUTES_MS, clock: clock.now })
  };
  const takeDaily = createDailyCounter(assistantDailyLimit, clock.now);
  const queues = new Map();
  const log = createSafeLog(logger);
  const recordSafely = createRecorder(log);
  const runner = createBackgroundRunner({ clock, log, deadlineMs: replyDeadlineMs });
  const { runInBackground } = runner;
  const { send, sendBusy, render } = createLineReplies({
    messaging,
    breakers,
    tickets,
    read,
    withTransaction,
    models,
    clock,
    liffAppUrl,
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
    let queue = queues.get(context.key);
    if (!queue) {
      queue = { tail: Promise.resolve(), waiting: 0 };
      queues.set(context.key, queue);
    }
    if (queue.waiting >= MAX_WAITING) {
      // Only a message known to be for the bot hears about it; a quoted one is not checked yet.
      if (context.addressed) {
        runInBackground((signal, correlationId) =>
          send({ ...context, correlationId }, signal, [TEXT.stillAnswering])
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
    if (signal.aborted) return;
    if (!item.addressed) {
      const known = await withTransaction((tx) =>
        models.botMessages.findExisting([item.quotedMessageId], { tx })
      );
      if (!isAddressed(item.event, { botMessageIds: known })) return;
    }
    const fresh = await withTransaction((tx) =>
      models.events.insertIfNew(item.eventId, { tx, receivedAt: seconds(clock.now()) })
    );
    if (!fresh) return;
    if (item.messageType !== 'text') {
      if (!item.isGroup) await send(item, signal, [TEXT.textOnly]);
      return;
    }
    if (!item.text) return void (await send(item, signal, [TEXT.empty]));
    if (!takeQuota(item)) return void (await sendLimited(item, signal));
    if (!assistant || typeof assistant.runTurn !== 'function' || !takeDaily()) {
      return void (await sendBusy(item, signal, { catalog: true }));
    }
    if (clock.now() >= item.cutoffAt) return void (await sendBusy(item, signal));
    await answer(item, signal);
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
    const history = await loadHistory(item.key);
    const sender = { lineUserId: item.userId, isGroup: item.isGroup };
    if (!item.isGroup) {
      startLoading(item);
      if (history.length === 0) {
        const name = await readName(item);
        if (name) sender.name = name;
      }
    }
    const outcome = await runAssistant(item, signal, { text, history, sender });
    if (outcome.busy) return sendBusy(item, signal, { catalog: outcome.catalog });
    const { result } = outcome;
    logUsage(item, result?.usage);
    const messages = await render(item, result);
    if (await send(item, signal, messages)) await saveTurns(item, text, result);
  }

  async function loadHistory(key) {
    const since = seconds(clock.now()) - HISTORY_WINDOW_S;
    const rows = await withTransaction((tx) =>
      models.conversations.listRecent(key, { since, limit: HISTORY_TURNS }, { tx })
    );
    return (Array.isArray(rows) ? rows : [])
      .slice(-HISTORY_TURNS)
      .map(({ role, content }) => ({ role, content }));
  }

  async function readName(item) {
    try {
      const name = await read?.readOwnName?.(item.userId);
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
                ticket = await breakers.openai.permit();
              } catch (error) {
                breakerOpen = true;
                throw error;
              }
              const run = Promise.resolve().then(() =>
                assistant.runTurn({ ...input, signal: ai.signal })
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
        recordSafely(breakers.openai, ticket, null);
        if (aiSignal.aborted) {
          log('warn', 'LINE late result dropped', {
            correlationId: item.correlationId,
            user: userHash(item.userId)
          });
        }
      },
      (error) => recordSafely(breakers.openai, ticket, error)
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
      await withTransaction((tx) => models.conversations.insertTurns(turns, { tx }));
    } catch (error) {
      log('warn', 'LINE history save failed', {
        correlationId: item.correlationId,
        code: safeCode(error)
      });
    }
  }

  return Object.freeze({ accept, isAddressed, runInBackground, idle: runner.idle });
}

module.exports = { createLineEventService, isAddressed };
