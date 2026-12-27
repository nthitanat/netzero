const mysql = require('mysql2/promise');
const config = require('./env');
const { createTransactionRunner } = require('./withTransaction');
const { createProviderAdmission } = require('./providerAdmission');
const { SECRET_FORMATS, readSecretFile, liffAppUrl } = require('./lineSecrets');
const { createLineLoginClient } = require('../adapters/lineLoginClient');
const { createLineMessagingClient } = require('../adapters/lineMessagingClient');
const { createProviderBreaker } = require('../services/ProviderBreaker');
const { createLineAccountService } = require('../services/LineAccountService');
const { createLineOrderTicketService } = require('../services/LineOrderTicketService');
const { createLineEventService } = require('../services/LineEventService');
const { createLineCleanupService } = require('../services/LineCleanupService');
const { createAssistantReadService } = require('../services/AssistantReadService');
const { createAssistantService } = require('../services/AssistantService');
const { createOpenAiAssistantClient } = require('../adapters/openAiAssistantClient');
const { hashLineId } = require('../security/logIdentifiers');
const { createLineSignatureVerifier } = require('../security/lineSignature');
const { applicationError, authenticationError: fail } = require('../errors/applicationError');

// The assistant's own pool, so it can never exhaust the main pool (design 6.11).
const POOL_LIMITS = Object.freeze({ connectionLimit: 2, queueLimit: 16 });
const PROVIDERS = ['line-login', 'line-messaging', 'openai'];
const LIFF_ID = /^[0-9]{6,20}-[A-Za-z0-9]{4,32}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
// LINE messages open the LIFF pages through LINE's own URL (plan Task 13), which LINE turns into
// the endpoint URL (NETZERO_LIFF_APP_URL) inside the app. That endpoint URL is kept for the ASEM
// return and the reply-link allow-list only.
const LIFF_URL = 'https://liff.line.me/';
// Codes that may appear in the one "disabled" log line; anything else is LINE_RUNTIME_FAILED.
const LOGGED_CODES = new Set(['AUTH_NOT_READY', 'AUTH_CONFIG_INVALID', 'AUTH_SCHEMA_NOT_READY']);
// The failing setting's NAME may follow the code in that line; never its value, path or contents.
const SETTING_NAMES = Object.freeze({
  enabled: 'LINE_ASSISTANT_ENABLED',
  localRefresh: 'LOCAL_REFRESH_ENABLED',
  liffId: 'LINE_LIFF_ID',
  liffAppUrl: 'NETZERO_LIFF_APP_URL',
  assistantModel: 'ASSISTANT_MODEL',
  assistantDailyLimit: 'ASSISTANT_DAILY_LIMIT',
  assistantMaxActive: 'ASSISTANT_MAX_ACTIVE',
  replyDeadlineMs: 'LINE_REPLY_DEADLINE_MS',
  channelSecretFile: 'LINE_CHANNEL_SECRET_FILE',
  channelAccessTokenFile: 'LINE_CHANNEL_ACCESS_TOKEN_FILE',
  loginChannelIdFile: 'LINE_LOGIN_CHANNEL_ID_FILE',
  openAiKeyFile: 'OPENAI_API_KEY_FILE',
  logHashKeyFile: 'LINE_LOG_HASH_KEY_FILE',
  tables: 'line tables'
});
const LOGGED_SETTINGS = new Set(Object.values(SETTING_NAMES));
// Each secret and the setting holding its file path.
const SECRET_FILES = Object.freeze([
  ['channelSecret', 'channelSecretFile'],
  ['channelAccessToken', 'channelAccessTokenFile'],
  ['loginChannelId', 'loginChannelIdFile'],
  ['openAiKey', 'openAiKeyFile'],
  ['logHashKey', 'logHashKeyFile']
]);
// The tables and columns the feature uses, checked in the authReadiness style.
const REQUIRED_COLUMNS = Object.freeze({
  line_account_links: [
    'line_user_id',
    'user_id',
    'is_line_only',
    'credential_generation',
    'linked_at',
    'display_name',
    'contact_line_id'
  ],
  line_link_changes: [
    'id',
    'line_user_id',
    'from_user_id',
    'to_user_id',
    'moved_reservation_ids',
    'created_at',
    'expires_at',
    'undone_at',
    'copied_contact_fields'
  ],
  line_order_tickets: ['id', 'line_user_id', 'product_id', 'quantity', 'expires_at', 'used_at'],
  line_webhook_events: ['event_id', 'received_at'],
  line_bot_messages: ['message_id', 'conversation_key', 'sent_at'],
  assistant_conversations: ['id', 'conversation_key', 'role', 'content', 'created_at'],
  asem_provider_health: ['provider', 'failures', 'open_until', 'probe_until', 'probe', 'epoch']
});

function coded(code, message, cause) {
  const error = new Error(message, cause ? { cause } : undefined);
  error.code = code;
  return error;
}

// AUTH_NOT_READY naming the setting (a SETTING_NAMES key) for the disabled log line.
const notReady = (key) => Object.assign(fail('AUTH_NOT_READY'), { setting: SETTING_NAMES[key] });
function named(key, read) {
  try {
    return read();
  } catch (error) {
    if (error?.code === 'AUTH_NOT_READY') throw notReady(key);
    throw error;
  }
}

function readSettings(line) {
  const positive = (value) => Number.isSafeInteger(value) && value > 0;
  const checks = [
    ['liffId', typeof line.liffId === 'string' && LIFF_ID.test(line.liffId)],
    ['assistantModel', typeof line.assistantModel === 'string' && MODEL.test(line.assistantModel)],
    ['assistantDailyLimit', positive(line.assistantDailyLimit)],
    ['assistantMaxActive', positive(line.assistantMaxActive)],
    ['replyDeadlineMs', positive(line.replyDeadlineMs)]
  ];
  for (const [key, valid] of checks) if (!valid) throw notReady(key);
  return Object.freeze({
    liffId: line.liffId,
    liffAppUrl: named('liffAppUrl', () => liffAppUrl(line.liffAppUrl)),
    liffBase: LIFF_URL + line.liffId,
    assistantModel: line.assistantModel,
    assistantDailyLimit: line.assistantDailyLimit,
    assistantMaxActive: line.assistantMaxActive,
    replyDeadlineMs: line.replyDeadlineMs
  });
}

// Secrets stay in this closure and in buildServices; they never reach process.env or the runtime.
function readSecrets(line) {
  const secrets = {};
  const seen = new Set();
  for (const [name, key] of SECRET_FILES) {
    const value = named(key, () => readSecretFile(line[key], SECRET_FORMATS[name]));
    // The same value in two files: the later setting is named.
    if (seen.has(value)) throw notReady(key);
    seen.add(value);
    secrets[name] = value;
  }
  return secrets;
}

async function verifyLineReadiness(database) {
  const names = Object.keys(REQUIRED_COLUMNS);
  const parameters = names.map(() => '?').join(',');
  try {
    const [columns] = await database.execute(
      `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${parameters})`,
      names
    );
    const present = new Set(columns.map((column) => column.tableName + '.' + column.columnName));
    for (const [table, fields] of Object.entries(REQUIRED_COLUMNS)) {
      if (fields.some((field) => !present.has(table + '.' + field))) throw new Error('missing');
    }
    const [tables] = await database.execute(
      `SELECT TABLE_NAME AS tableName, ENGINE AS engine FROM information_schema.TABLES
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (${parameters})`,
      names
    );
    if (names.some((name) => !tables.some((t) => t.tableName === name && t.engine === 'InnoDB'))) {
      throw new Error('engine');
    }
  } catch (error) {
    throw Object.assign(
      coded('AUTH_SCHEMA_NOT_READY', 'LINE assistant storage is not ready', error),
      { setting: SETTING_NAMES.tables }
    );
  }
}

// Hosts whose links may stay in an assistant reply (design 6.5): the https origins in
// CORS_ORIGIN (the NetZero and Glocal sites), the public API host (NETZERO_PUBLIC_API_BASE_URL),
// the LIFF app host (NETZERO_LIFF_APP_URL) and LINE's LIFF host. Every other link is removed.
function assistantAllowedHosts({ corsOrigins = [], publicApiBase, liffAppUrl } = {}) {
  const hosts = new Set(['liff.line.me']);
  for (const value of [
    ...(Array.isArray(corsOrigins) ? corsOrigins : []),
    publicApiBase,
    liffAppUrl
  ]) {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && !url.username && !url.password) {
        hosts.add(url.hostname.toLowerCase());
      }
    } catch {
      // Not a URL: contributes no host.
    }
  }
  return [...hosts];
}

// Builds the feature's services, synchronously, to be added to the runtime: accounts (Tasks 7-9),
// tickets (Task 11), events (Task 15), the assistant with its read service (Task 16) and the
// retention cleanup (Task 18). `secrets` holds channelSecret, channelAccessToken, loginChannelId,
// openAiKey and logHashKey; the OpenAI key goes only to the adapter's constructor. Account writes
// use the main pool (they are sign-in writes, like AuthService); tickets are created on the
// assistant pool and spent inside the reservation's main-pool transaction. Tickets verify ID
// tokens through the account service's breaker. Webhook events (Task 15) run on the assistant
// pool; the read service uses the existing module services on the main pool. The event service
// already runs each AI turn under the openai breaker and the admission cap.
function buildServices(runtime, secrets, { fetchImpl } = {}) {
  // The connect notice (Task 17) is sent by the event service, which owns the database slots
  // and the line-messaging breaker; the account service reaches it through this forwarder.
  let events;
  const notifier = { connected: (notice) => events.notifier.connected(notice) };
  const accounts = createLineAccountService({
    login: runtime.login,
    breaker: runtime.breakers['line-login'],
    notifier
  });
  const tickets = createLineOrderTicketService({
    withTransaction: runtime.withTransaction,
    login: { verifyIdToken: accounts.verifyIdToken }
  });
  const read = createAssistantReadService({ accounts });
  const assistant = createAssistantService({
    client: createOpenAiAssistantClient({
      apiKey: secrets.openAiKey,
      model: runtime.settings.assistantModel,
      ...(fetchImpl ? { fetchImpl } : {})
    }),
    read,
    allowedHosts: assistantAllowedHosts({
      corsOrigins: config.cors?.origin,
      publicApiBase: config.publicApiBase,
      liffAppUrl: runtime.settings.liffAppUrl
    })
  });
  events = createLineEventService({
    pool: runtime.pool,
    withTransaction: runtime.withTransaction,
    messaging: runtime.messaging,
    assistant,
    read,
    tickets,
    accounts,
    breakers: runtime.breakers,
    admission: runtime.admission,
    config: runtime.settings,
    hashId: runtime.hashId
  });
  // Retention cleanup (Task 18) runs on the assistant pool, one batch at a time under the same
  // database slots as the event pipeline. It never throws.
  const cleanupService = createLineCleanupService({
    withTransaction: runtime.withTransaction,
    run: (operation) => events.onDatabase(operation),
    log: (level, message, data) => {
      try {
        console[level === 'warn' ? 'warn' : 'log'](message, data);
      } catch {
        // Logging must not fail the cleanup.
      }
    }
  });
  return { accounts, tickets, read, assistant, events, cleanup: cleanupService.cleanup };
}

// A thenable would add nothing to the frozen runtime, so refuse it and disable the feature.
function readServices(services) {
  if (services === null || typeof services !== 'object' || typeof services.then === 'function') {
    if (typeof services?.then === 'function') Promise.resolve(services).catch(() => {});
    throw coded('LINE_RUNTIME_FAILED', 'LINE services must be built synchronously');
  }
  return services;
}

function writeLog(logger, level, line) {
  try {
    (logger?.[level] || logger?.log)?.call(logger, line);
  } catch {
    // Logging must not turn a feature failure into a startup failure.
  }
}

async function createRuntime({ env, database, createPool, fetchImpl, build }, state) {
  const line = env.line;
  if (line.enabled === false) return null;
  if (line.enabled !== true) throw notReady('enabled');
  if (env.auth?.localRefreshEnabled !== true) {
    throw Object.assign(coded('AUTH_CONFIG_INVALID', 'LINE assistant needs local refresh'), {
      setting: SETTING_NAMES.localRefresh
    });
  }
  const settings = readSettings(line);
  const secrets = readSecrets(line);
  await verifyLineReadiness(database);
  state.pool = createPool({ ...env.database, ...POOL_LIMITS });
  const pool = state.pool;
  const withTransaction = createTransactionRunner(pool);
  const adapterOptions = fetchImpl ? { fetchImpl } : {};
  const runtime = {
    settings,
    pool,
    withTransaction,
    login: createLineLoginClient({ channelId: secrets.loginChannelId, ...adapterOptions }),
    messaging: createLineMessagingClient({
      accessToken: secrets.channelAccessToken,
      ...adapterOptions
    }),
    breakers: Object.freeze(
      Object.fromEntries(
        PROVIDERS.map((provider) => [
          provider,
          createProviderBreaker({ withTransaction, provider })
        ])
      )
    ),
    admission: createProviderAdmission(settings.assistantMaxActive),
    hashId: (lineUserId) => hashLineId(secrets.logHashKey, lineUserId),
    // The webhook's signature check (Task 14); the channel secret stays in its closure.
    verifySignature: createLineSignatureVerifier(secrets.channelSecret),
    cleanup: async () => 0
  };
  return Object.freeze(
    Object.assign(runtime, readServices(build(runtime, secrets, adapterOptions)))
  );
}

let current = null;
let starting;

// Builds the LINE feature once. Any failure turns off only this feature: one log line and null.
// It never throws and makes no provider call.
function initLineRuntime({
  env = config,
  database,
  logger = console,
  createPool = mysql.createPool,
  fetchImpl,
  buildServices: build = buildServices
} = {}) {
  if (starting) return starting;
  starting = (async () => {
    const state = {};
    try {
      current = await createRuntime({ env, database, createPool, fetchImpl, build }, state);
      if (current) writeLog(logger, 'log', 'LINE assistant enabled');
      return current;
    } catch (error) {
      current = null;
      if (state.pool) {
        try {
          await state.pool.end();
        } catch {
          // The pool never served a request.
        }
      }
      const code = LOGGED_CODES.has(error?.code) ? error.code : 'LINE_RUNTIME_FAILED';
      const showSetting = LOGGED_CODES.has(code) && LOGGED_SETTINGS.has(error?.setting);
      writeLog(
        logger,
        'warn',
        'LINE assistant disabled: ' + code + (showSetting ? ` (${error.setting})` : '')
      );
      return null;
    }
  })();
  return starting;
}

function requireLineRuntime() {
  if (!current) throw applicationError('AUTH_NOT_READY', 'The LINE assistant is not available');
  return current;
}

// The webhook signature checker, or null while the feature is off (the webhook then answers 200
// and ignores the delivery).
function getLineWebhookVerifier() {
  return typeof current?.verifySignature === 'function' ? current.verifySignature : null;
}

// Session renewal for netzero-line-liff: false unless the account service says exactly true.
async function checkLineRefresh({ clientId, userId, tx } = {}) {
  const accounts = current?.accounts;
  if (typeof accounts?.checkRefresh !== 'function') return false;
  return (await accounts.checkRefresh({ clientId, userId, tx })) === true;
}

module.exports = {
  initLineRuntime,
  requireLineRuntime,
  getLineWebhookVerifier,
  checkLineRefresh,
  verifyLineReadiness,
  assistantAllowedHosts
};
