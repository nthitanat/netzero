const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SECRETS = {
  channelSecretFile: '0123456789abcdef0123456789abcdef',
  channelAccessTokenFile: 'TokenValue0123456789+/=._-TokenValue',
  loginChannelIdFile: '1650000000',
  openAiKeyFile: 'sk-OpenAiKeyValue0123456789_-abc',
  logHashKeyFile: 'LogHashKeyValue_0123456789-abcdefghijklmnopqrs'
};
// The six LINE tables and the shared breaker table, with the columns the feature uses.
const TABLES = {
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
};

let dir;
let files;
beforeEach(() => {
  jest.resetModules();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'line-runtime-'));
  files = {};
  for (const [name, value] of Object.entries(SECRETS)) {
    files[name] = path.join(dir, name);
    fs.writeFileSync(files[name], value + '\n', { mode: 0o600 });
  }
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  jest.restoreAllMocks();
});

const load = () => require('./lineRuntime');
function makeEnv(line = {}, auth = { localRefreshEnabled: true }) {
  return {
    auth,
    database: {
      host: 'db.invalid',
      user: 'app',
      database: 'netzero',
      connectionLimit: 10,
      queueLimit: 60
    },
    line: {
      enabled: true,
      liffId: '2000000000-AbCdEfGh',
      liffAppUrl: 'https://engagement.example.test/netzero/liff/',
      ...files,
      assistantModel: 'gpt-4.1-mini',
      assistantDailyLimit: 2000,
      assistantMaxActive: 8,
      replyDeadlineMs: 25000,
      ...line
    }
  };
}
function schemaDatabase(tables = TABLES) {
  return {
    execute: jest.fn(async (sql) => {
      if (sql.includes('information_schema.COLUMNS')) {
        return [
          Object.entries(tables).flatMap(([tableName, columns]) =>
            columns.map((columnName) => ({ tableName, columnName }))
          )
        ];
      }
      if (sql.includes('information_schema.TABLES')) {
        return [Object.keys(tables).map((tableName) => ({ tableName, engine: 'InnoDB' }))];
      }
      throw new Error('unexpected query');
    })
  };
}
function fakePool() {
  const connection = {
    beginTransaction: jest.fn(async () => {}),
    commit: jest.fn(async () => {}),
    rollback: jest.fn(async () => {}),
    release: jest.fn(),
    destroy: jest.fn(),
    execute: jest.fn(async () => [
      [{ provider: 'x', failures: '[]', open_until: 0, probe_until: 0, probe: null, epoch: 0 }]
    ])
  };
  return {
    connection,
    getConnection: jest.fn(async () => connection),
    end: jest.fn(async () => {})
  };
}
function makeLogger() {
  const lines = [];
  const record = (...args) => lines.push(args.map(String).join(' '));
  return {
    lines,
    log: jest.fn(record),
    info: jest.fn(record),
    warn: jest.fn(record),
    error: jest.fn(record)
  };
}
async function boot({
  env = makeEnv(),
  database = schemaDatabase(),
  pool = fakePool(),
  fetchImpl = jest.fn()
} = {}) {
  const logger = makeLogger();
  const createPool = jest.fn(() => pool);
  const module = load();
  const runtime = await module.initLineRuntime({ env, database, logger, createPool, fetchImpl });
  return { runtime, logger, createPool, database, pool, fetchImpl, module };
}
// One line naming the code and, when known, the failing setting's name (never its value).
function expectDisabled({ runtime, logger }, code, setting) {
  expect(runtime).toBeNull();
  expect(logger.lines).toEqual([
    'LINE assistant disabled: ' + code + (setting ? ` (${setting})` : '')
  ]);
}
const SECRET_SETTINGS = {
  channelSecretFile: 'LINE_CHANNEL_SECRET_FILE',
  channelAccessTokenFile: 'LINE_CHANNEL_ACCESS_TOKEN_FILE',
  loginChannelIdFile: 'LINE_LOGIN_CHANNEL_ID_FILE',
  openAiKeyFile: 'OPENAI_API_KEY_FILE',
  logHashKeyFile: 'LINE_LOG_HASH_KEY_FILE'
};
function expectNoSecretIn(text) {
  for (const value of Object.values(SECRETS)) expect(text).not.toContain(value);
  expect(text).not.toContain(dir);
}

test('disabled switch returns null without reading files', async () => {
  const module = load();
  const spies = ['openSync', 'readFileSync', 'statSync', 'readSync'].map((name) =>
    jest.spyOn(fs, name)
  );
  const logger = makeLogger();
  const database = schemaDatabase();
  const createPool = jest.fn();
  const runtime = await module.initLineRuntime({
    env: makeEnv({ enabled: false }),
    database,
    logger,
    createPool
  });
  expect(runtime).toBeNull();
  expect(logger.lines).toEqual([]);
  for (const spy of spies) {
    expect(spy.mock.calls.filter(([file]) => String(file).startsWith(dir))).toEqual([]);
  }
  expect(database.execute).not.toHaveBeenCalled();
  expect(createPool).not.toHaveBeenCalled();
});

test('an invalid switch value disables the feature with one line', async () => {
  const result = await boot({ env: makeEnv({ enabled: null }) });
  expectDisabled(result, 'AUTH_NOT_READY', 'LINE_ASSISTANT_ENABLED');
  expect(result.database.execute).not.toHaveBeenCalled();
});

test('the feature needs local refresh', async () => {
  const result = await boot({ env: makeEnv({}, { localRefreshEnabled: false }) });
  expectDisabled(result, 'AUTH_CONFIG_INVALID', 'LOCAL_REFRESH_ENABLED');
  expect(result.createPool).not.toHaveBeenCalled();
});

test('bad secret disables only the feature and logs one line without the value', async () => {
  fs.writeFileSync(files.channelSecretFile, 'NOT-A-HEX-SECRET ' + SECRETS.openAiKeyFile);
  const result = await boot();
  expectDisabled(result, 'AUTH_NOT_READY', 'LINE_CHANNEL_SECRET_FILE');
  expectNoSecretIn(result.logger.lines.join('\n'));
  expect(result.logger.lines.join('\n')).not.toContain('NOT-A-HEX-SECRET');
  expect(result.database.execute).not.toHaveBeenCalled();
  expect(result.createPool).not.toHaveBeenCalled();
});

test('every secret file is checked', async () => {
  for (const name of Object.keys(SECRETS)) {
    jest.resetModules();
    const result = await boot({ env: makeEnv({ [name]: path.join(dir, 'missing') }) });
    expectDisabled(result, 'AUTH_NOT_READY', SECRET_SETTINGS[name]);
    expectNoSecretIn(result.logger.lines.join('\n'));
  }
});

test('the same value in two secret files disables the feature', async () => {
  fs.writeFileSync(files.channelAccessTokenFile, SECRETS.logHashKeyFile);
  const result = await boot();
  expectDisabled(result, 'AUTH_NOT_READY', 'LINE_LOG_HASH_KEY_FILE');
  expectNoSecretIn(result.logger.lines.join('\n'));
});

test('bad settings disable the feature', async () => {
  for (const [line, setting] of [
    [{ liffAppUrl: 'http://engagement.example.test/netzero/liff/' }, 'NETZERO_LIFF_APP_URL'],
    [{ liffAppUrl: 'https://engagement.example.test/netzero/' }, 'NETZERO_LIFF_APP_URL'],
    [{ liffAppUrl: '' }, 'NETZERO_LIFF_APP_URL'],
    [{ liffId: '' }, 'LINE_LIFF_ID'],
    [{ liffId: 'not a liff id' }, 'LINE_LIFF_ID'],
    [{ assistantModel: '' }, 'ASSISTANT_MODEL'],
    [{ assistantDailyLimit: 0 }, 'ASSISTANT_DAILY_LIMIT'],
    [{ assistantMaxActive: Number.NaN }, 'ASSISTANT_MAX_ACTIVE'],
    [{ replyDeadlineMs: -1 }, 'LINE_REPLY_DEADLINE_MS']
  ]) {
    jest.resetModules();
    const result = await boot({ env: makeEnv(line) });
    expectDisabled(result, 'AUTH_NOT_READY', setting);
    expect(result.logger.lines.join('\n')).not.toContain('engagement.example.test');
    expect(result.database.execute).not.toHaveBeenCalled();
  }
});

test('missing LINE tables disables the feature', async () => {
  for (const missing of Object.keys(TABLES)) {
    jest.resetModules();
    const tables = { ...TABLES };
    delete tables[missing];
    const result = await boot({ database: schemaDatabase(tables) });
    expectDisabled(result, 'AUTH_SCHEMA_NOT_READY', 'line tables');
    expect(result.createPool).not.toHaveBeenCalled();
  }
  jest.resetModules();
  const oneColumn = { ...TABLES, line_order_tickets: TABLES.line_order_tickets.slice(1) };
  expectDisabled(
    await boot({ database: schemaDatabase(oneColumn) }),
    'AUTH_SCHEMA_NOT_READY',
    'line tables'
  );
});

test('an unreachable database disables the feature instead of throwing', async () => {
  const database = {
    execute: jest.fn(async () => {
      throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    })
  };
  expectDisabled(await boot({ database }), 'AUTH_SCHEMA_NOT_READY', 'line tables');
});

test('initLineRuntime never throws, even when every dependency throws', async () => {
  const thrower = () => {
    throw new Error('boom ' + SECRETS.channelSecretFile);
  };
  const logger = { log: thrower, info: thrower, warn: thrower, error: thrower };
  const { initLineRuntime } = load();
  await expect(
    initLineRuntime({ env: makeEnv(), database: { execute: thrower }, logger, createPool: thrower })
  ).resolves.toBeNull();
  jest.resetModules();
  await expect(
    load().initLineRuntime({
      env: makeEnv(),
      database: schemaDatabase(),
      logger,
      createPool: thrower
    })
  ).resolves.toBeNull();
  jest.resetModules();
  await expect(
    load().initLineRuntime({ env: undefined, database: undefined, logger: undefined })
  ).resolves.toBeNull();
});

test('a failure after the pool exists closes the pool', async () => {
  const pool = fakePool();
  const logger = makeLogger();
  const runtime = await load().initLineRuntime({
    env: makeEnv(),
    database: schemaDatabase(),
    logger,
    createPool: () => pool,
    buildServices: () => {
      throw new Error('build failed');
    }
  });
  expect(runtime).toBeNull();
  expect(pool.end).toHaveBeenCalledTimes(1);
  expect(logger.lines).toEqual(['LINE assistant disabled: LINE_RUNTIME_FAILED']);
});

test('secrets never reach process.env', async () => {
  const before = Object.keys(process.env).sort();
  const values = { ...process.env };
  const { runtime } = await boot();
  expect(runtime).not.toBeNull();
  expect(Object.keys(process.env).sort()).toEqual(before);
  expect(process.env).toEqual(values);
  for (const value of Object.values(process.env)) expectNoSecretIn(String(value));
});

test('a working setup builds the runtime without calling any provider', async () => {
  const result = await boot();
  const { runtime, createPool, fetchImpl, logger } = result;
  expect(runtime).not.toBeNull();
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(createPool).toHaveBeenCalledTimes(1);
  expect(createPool.mock.calls[0][0]).toMatchObject({
    host: 'db.invalid',
    connectionLimit: 2,
    queueLimit: 16
  });
  expect(runtime.pool).toBe(result.pool);
  expect(typeof runtime.withTransaction).toBe('function');
  expect(typeof runtime.login.verifyIdToken).toBe('function');
  expect(typeof runtime.messaging.reply).toBe('function');
  expect(Object.keys(runtime.breakers).sort()).toEqual(['line-login', 'line-messaging', 'openai']);
  expect(typeof runtime.admission).toBe('function');
  expect(runtime.settings).toEqual({
    liffId: '2000000000-AbCdEfGh',
    liffAppUrl: 'https://engagement.example.test/netzero/liff/',
    // LINE messages link into LIFF through LINE's URL, never the endpoint URL (plan Task 13).
    liffBase: 'https://liff.line.me/2000000000-AbCdEfGh',
    assistantModel: 'gpt-4.1-mini',
    assistantDailyLimit: 2000,
    assistantMaxActive: 8,
    replyDeadlineMs: 25000
  });
  await expect(runtime.cleanup()).resolves.toBe(0);
  expect(Object.isFrozen(runtime)).toBe(true);
  expect(logger.lines).toEqual(['LINE assistant enabled']);
  // No secret is reachable from the runtime's enumerable state.
  const seen = new Set();
  const walk = (value) => {
    if (
      value === null ||
      (typeof value !== 'object' && typeof value !== 'function') ||
      seen.has(value)
    ) {
      if (typeof value === 'string') expectNoSecretIn(value);
      return;
    }
    seen.add(value);
    for (const key of Object.keys(value)) walk(value[key]);
  };
  walk(runtime.settings);
  walk(Object.fromEntries(Object.entries(runtime).filter(([key]) => key !== 'pool')));
});

test('hashId hashes a LINE id with the log-hash key', async () => {
  const { runtime } = await boot();
  const { hashLineId } = require('../security/logIdentifiers');
  const lineUserId = 'U' + 'a'.repeat(32);
  expect(runtime.hashId(lineUserId)).toBe(hashLineId(SECRETS.logHashKeyFile, lineUserId));
  expect(runtime.hashId(lineUserId)).not.toContain(lineUserId);
});

test('breakers run on the dedicated pool, one row per provider', async () => {
  const result = await boot();
  await result.runtime.breakers.openai.permit();
  const providers = result.pool.connection.execute.mock.calls.map(([, args]) => args?.[0]);
  expect(providers).toContain('openai');
  expect(result.database.execute).toHaveBeenCalledTimes(2);
});

test('the runtime is built once', async () => {
  const result = await boot();
  const again = await result.module.initLineRuntime({
    env: makeEnv(),
    database: schemaDatabase(),
    logger: makeLogger(),
    createPool: result.createPool
  });
  expect(again).toBe(result.runtime);
  expect(result.createPool).toHaveBeenCalledTimes(1);
});

test('requireLineRuntime throws AUTH_NOT_READY when disabled', async () => {
  const off = await boot({ env: makeEnv({ enabled: false }) });
  expect(() => off.module.requireLineRuntime()).toThrow(
    expect.objectContaining({ code: 'AUTH_NOT_READY', statusCode: 503 })
  );
  jest.resetModules();
  expect(() => load().requireLineRuntime()).toThrow(
    expect.objectContaining({ code: 'AUTH_NOT_READY' })
  );
  jest.resetModules();
  const on = await boot();
  expect(on.module.requireLineRuntime()).toBe(on.runtime);
});

test('checkLineRefresh is false when the feature is off or the link lookup fails', async () => {
  const input = { clientId: 'netzero-line-liff', userId: 7, tx: {} };
  const off = await boot({ env: makeEnv({ enabled: false }) });
  await expect(off.module.checkLineRefresh(input)).resolves.toBe(false);
  jest.resetModules();
  const on = await boot();
  // A transaction that cannot run a query fails closed instead of throwing.
  await expect(on.module.checkLineRefresh(input)).resolves.toBe(false);
});

test('the runtime wires the LINE account service to the login breaker', async () => {
  const { runtime, module } = await boot();
  expect(Object.keys(runtime.accounts).sort()).toEqual([
    'checkRefresh',
    'connect',
    'createAutomaticAccount',
    'readStatus',
    'resolveLinkedUser',
    'signIn',
    'undo',
    'unlink',
    'verifyIdToken'
  ]);
  expect(Object.isFrozen(runtime.accounts)).toBe(true);
  // checkLineRefresh reaches the real service: a live link on the caller's transaction is true.
  const rows = {
    link: {
      line_user_id: 'U' + 'a'.repeat(32),
      user_id: 7,
      is_line_only: 1,
      credential_generation: 2,
      linked_at: 1
    },
    user: { id: 7, role: 'user', isActive: 1, credential_generation: 2 }
  };
  const tx = {
    execute: jest.fn(async (sql) => {
      if (sql.includes('line_account_links')) return [[rows.link]];
      if (sql.includes('FROM users')) return [[rows.user]];
      throw new Error('unexpected query');
    })
  };
  const input = { clientId: 'netzero-line-liff', userId: 7, tx };
  await expect(module.checkLineRefresh(input)).resolves.toBe(true);
  rows.user.role = 'admin';
  await expect(module.checkLineRefresh(input)).resolves.toBe(false);
  // Sign-in goes through the line-login breaker before calling LINE: an open breaker refuses.
  const permit = jest
    .spyOn(runtime.breakers['line-login'], 'permit')
    .mockRejectedValue(Object.assign(new Error('open'), { code: 'PROVIDER_UNAVAILABLE' }));
  const verify = jest.spyOn(runtime.login, 'verifyIdToken');
  await expect(runtime.accounts.signIn({ idToken: 'token' })).rejects.toMatchObject({
    code: 'PROVIDER_UNAVAILABLE'
  });
  expect(permit).toHaveBeenCalledTimes(1);
  expect(verify).not.toHaveBeenCalled();
});

test('buildServices returning a promise disables the feature instead of dropping services', async () => {
  for (const build of [() => Promise.resolve({}), () => Promise.reject(new Error('late'))]) {
    jest.resetModules();
    const pool = fakePool();
    const logger = makeLogger();
    const { initLineRuntime, checkLineRefresh } = load();
    const runtime = await initLineRuntime({
      env: makeEnv(),
      database: schemaDatabase(),
      logger,
      createPool: () => pool,
      buildServices: build
    });
    expect(runtime).toBeNull();
    expect(pool.end).toHaveBeenCalledTimes(1);
    expect(logger.lines).toEqual(['LINE assistant disabled: LINE_RUNTIME_FAILED']);
    await expect(checkLineRefresh({ clientId: 'netzero-line-liff', userId: 7 })).resolves.toBe(
      false
    );
  }
});

test('the ticket service verifies ID tokens through the same login breaker', async () => {
  const { runtime } = await boot();
  expect(Object.keys(runtime.tickets).sort()).toEqual([
    'checkTicket',
    'consumeWithinTransaction',
    'createTicket'
  ]);
  expect(Object.isFrozen(runtime.tickets)).toBe(true);
  const permit = jest
    .spyOn(runtime.breakers['line-login'], 'permit')
    .mockRejectedValue(Object.assign(new Error('open'), { code: 'PROVIDER_UNAVAILABLE' }));
  const verify = jest.spyOn(runtime.login, 'verifyIdToken');
  await expect(
    runtime.tickets.checkTicket({ ticketId: 'T'.repeat(43), idToken: 'token' })
  ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  expect(permit).toHaveBeenCalledTimes(1);
  expect(verify).not.toHaveBeenCalled();
  // A refused token is the account service's INVALID_GRANT, recorded as a non-failure.
  permit.mockResolvedValue({ probe: false });
  const record = jest.spyOn(runtime.breakers['line-login'], 'record').mockResolvedValue();
  verify.mockRejectedValue(Object.assign(new Error('bad'), { code: 'INVALID_GRANT' }));
  await expect(
    runtime.tickets.checkTicket({ ticketId: 'T'.repeat(43), idToken: 'token' })
  ).rejects.toMatchObject({ code: 'INVALID_GRANT' });
  expect(record).toHaveBeenCalledWith({ probe: false }, false);
});

test('checkLineRefresh asks the account service and accepts only true', async () => {
  const checkRefresh = jest.fn(async () => true);
  const logger = makeLogger();
  const { initLineRuntime, checkLineRefresh } = load();
  await initLineRuntime({
    env: makeEnv(),
    database: schemaDatabase(),
    logger,
    createPool: () => fakePool(),
    buildServices: () => ({ accounts: { checkRefresh } })
  });
  const input = { clientId: 'netzero-line-liff', userId: 7, tx: {} };
  await expect(checkLineRefresh(input)).resolves.toBe(true);
  expect(checkRefresh).toHaveBeenCalledWith(input);
  checkRefresh.mockResolvedValueOnce('yes');
  await expect(checkLineRefresh(input)).resolves.toBe(false);
});

test('booting from env.js with a missing secret file resolves null with exactly one log line', async () => {
  const keys = [
    'LINE_ASSISTANT_ENABLED',
    'LOCAL_REFRESH_ENABLED',
    'LINE_LIFF_ID',
    'NETZERO_LIFF_APP_URL',
    'LINE_CHANNEL_SECRET_FILE',
    'LINE_CHANNEL_ACCESS_TOKEN_FILE',
    'LINE_LOGIN_CHANNEL_ID_FILE',
    'OPENAI_API_KEY_FILE',
    'LINE_LOG_HASH_KEY_FILE',
    'ASSISTANT_MODEL'
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    LINE_ASSISTANT_ENABLED: 'true',
    LOCAL_REFRESH_ENABLED: 'true',
    LINE_LIFF_ID: '2000000000-AbCdEfGh',
    NETZERO_LIFF_APP_URL: 'https://engagement.example.test/netzero/liff/',
    LINE_CHANNEL_SECRET_FILE: path.join(dir, 'missing-channel-secret'),
    LINE_CHANNEL_ACCESS_TOKEN_FILE: files.channelAccessTokenFile,
    LINE_LOGIN_CHANNEL_ID_FILE: files.loginChannelIdFile,
    OPENAI_API_KEY_FILE: files.openAiKeyFile,
    LINE_LOG_HASH_KEY_FILE: files.logHashKeyFile,
    ASSISTANT_MODEL: 'gpt-4.1-mini'
  });
  try {
    for (const method of ['log', 'warn', 'error'])
      jest.spyOn(console, method).mockImplementation(() => {});
    const { initLineRuntime } = load();
    jest.restoreAllMocks();
    const logger = makeLogger();
    const database = schemaDatabase();
    const createPool = jest.fn(() => fakePool());
    await expect(initLineRuntime({ database, logger, createPool })).resolves.toBeNull();
    expect(logger.lines).toEqual([
      'LINE assistant disabled: AUTH_NOT_READY (LINE_CHANNEL_SECRET_FILE)'
    ]);
    expectNoSecretIn(logger.lines.join('\n'));
    expect(createPool).not.toHaveBeenCalled();
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});

test('the webhook verifier checks signatures with the channel secret and is null when off', async () => {
  const { createHmac } = require('node:crypto');
  const off = await boot({ env: makeEnv({ enabled: false }) });
  expect(off.runtime).toBeNull();
  expect(off.module.getLineWebhookVerifier()).toBeNull();

  jest.resetModules();
  const { module } = await boot();
  const verify = module.getLineWebhookVerifier();
  const body = Buffer.from('{"destination":"U","events":[]}');
  const sign = (secret) => createHmac('sha256', secret).update(body).digest('base64');
  expect(verify(body, sign(SECRETS.channelSecretFile))).toBe(true);
  expect(verify(body, sign(SECRETS.logHashKeyFile))).toBe(false);
  expect(Object.keys(verify)).toEqual([]);
});

test('the runtime wires the event service to the assistant pool and the assistant', async () => {
  const { runtime, pool, fetchImpl } = await boot();
  expect(Object.keys(runtime.events).sort()).toEqual([
    'accept',
    'idle',
    'isAddressed',
    'notifier',
    'onDatabase',
    'runInBackground'
  ]);
  expect(Object.keys(runtime.assistant)).toEqual(['runTurn']);
  expect(Object.keys(runtime.read).sort()).toEqual([
    'getProduct',
    'listCatalog',
    'readOwnName',
    'readOwnReservations',
    'searchProducts'
  ]);
  expect(Object.isFrozen(runtime.events)).toBe(true);
  expect(runtime.events.accept([])).toBeUndefined();
  expect(pool.getConnection).not.toHaveBeenCalled();
  const json = (body) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  // A fake OpenAI answer: no request leaves the process.
  fetchImpl.mockImplementation(async (url) =>
    String(url).startsWith('https://api.openai.com/')
      ? json({
          id: 'resp_1',
          object: 'response',
          created_at: 0,
          status: 'completed',
          model: 'gpt-4.1-mini',
          output: [
            {
              type: 'message',
              id: 'msg_1',
              status: 'completed',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Hello from the assistant', annotations: [] }]
            }
          ],
          usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 }
        })
      : json({ sentMessages: [{ id: '1', quoteToken: 'q' }] })
  );
  const event = {
    type: 'message',
    mode: 'active',
    webhookEventId: '01JTESTEVENT0000000000000A',
    timestamp: Date.now(),
    replyToken: 'reply-token',
    source: { type: 'user', userId: 'U' + 'a'.repeat(32) },
    message: { id: '1', type: 'text', text: 'hello' }
  };
  expect(runtime.events.accept([event])).toBeUndefined();
  await runtime.events.idle();
  const sql = pool.connection.execute.mock.calls.map(([statement]) => statement);
  expect(sql.some((statement) => statement.includes('INSERT INTO line_webhook_events'))).toBe(true);
  const openAi = fetchImpl.mock.calls.find(([url]) => String(url).includes('api.openai.com'));
  expect(new Headers(openAi[1].headers).get('authorization')).toBe(
    'Bearer ' + SECRETS.openAiKeyFile
  );
  const [url, init] = fetchImpl.mock.calls.find(([u]) => String(u).includes('/message/reply'));
  expect(url).toBe('https://api.line.me/v2/bot/message/reply');
  expect(JSON.parse(init.body).messages[0]).toEqual({
    type: 'text',
    text: 'Hello from the assistant'
  });
  for (const value of Object.values(process.env)) expectNoSecretIn(String(value));
});

test('cleanup deletes expired LINE rows on the assistant pool and never throws', async () => {
  const { runtime, pool } = await boot();
  const execute = pool.connection.execute;
  execute.mockClear();
  execute.mockImplementation(async () => [{ affectedRows: 0 }]);
  const before = Math.floor(Date.now() / 1000);
  await expect(runtime.cleanup()).resolves.toBe(0);
  const after = Math.floor(Date.now() / 1000);
  const deletes = execute.mock.calls.filter(([sql]) => String(sql).startsWith('DELETE FROM'));
  expect(deletes.map(([sql]) => sql.split(' ')[2])).toEqual([
    'line_webhook_events',
    'line_bot_messages',
    'assistant_conversations',
    'line_order_tickets',
    'line_link_changes'
  ]);
  expect(deletes.every(([sql]) => sql.endsWith('LIMIT 100'))).toBe(true);
  const ages = [1, 1, 7, 1, 30].map((days) => days * 86400);
  deletes.forEach(([, [cutoff]], index) => {
    expect(cutoff).toBeGreaterThanOrEqual(before - ages[index]);
    expect(cutoff).toBeLessThanOrEqual(after - ages[index]);
  });
  // A broken database gives 0 and one log line holding a code only.
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  execute.mockImplementation(async () => {
    throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.9 secret'), {
      code: 'ECONNREFUSED'
    });
  });
  await expect(runtime.cleanup()).resolves.toBe(0);
  expect(warn.mock.calls).toEqual([['LINE cleanup failed', { code: 'ECONNREFUSED' }]]);
  warn.mockRestore();
});

test('assistant replies may keep links only to https NetZero, Glocal and LIFF hosts', () => {
  const { assistantAllowedHosts } = load();
  expect(
    assistantAllowedHosts({
      corsOrigins: ['http://localhost:3001', 'https://engagement.chula.ac.th', 'not a url'],
      publicApiBase: 'https://engagement.chula.ac.th/netzero-api/api/v1',
      liffAppUrl: 'https://Engagement.Example.test/netzero/liff/'
    }).sort()
  ).toEqual(['engagement.chula.ac.th', 'engagement.example.test', 'liff.line.me']);
  expect(assistantAllowedHosts()).toEqual(['liff.line.me']);
});

test('the account service gets the connect notifier, which pushes the undo notice', async () => {
  let captured;
  let module;
  jest.isolateModules(() => {
    const actual = jest.requireActual('../services/LineAccountService');
    jest.doMock('../services/LineAccountService', () => ({
      createLineAccountService: (options) => {
        captured = options;
        return actual.createLineAccountService(options);
      }
    }));
    module = load();
  });
  jest.dontMock('../services/LineAccountService');
  const fetchImpl = jest.fn(async () => new Response('{}', { status: 200 }));
  const logger = makeLogger();
  const runtime = await module.initLineRuntime({
    env: makeEnv(),
    database: schemaDatabase(),
    logger,
    createPool: jest.fn(() => fakePool()),
    fetchImpl
  });
  expect(runtime).not.toBeNull();
  const lineUserId = 'U' + 'a'.repeat(32);
  await captured.notifier.connected({ lineUserId, undoId: 'undo-1', maskedAccount: 's***@x.com' });
  const [url, init] = fetchImpl.mock.calls.find(([target]) => target.endsWith('/message/push'));
  expect(url).toBe('https://api.line.me/v2/bot/message/push');
  expect(init.headers.Authorization).toBe('Bearer ' + SECRETS.channelAccessTokenFile);
  const body = JSON.parse(init.body);
  expect(body.to).toBe(lineUserId);
  expect(JSON.stringify(body.messages)).toContain(
    'https://liff.line.me/2000000000-AbCdEfGh#/liff/undo?change=undo-1'
  );
  expect(JSON.stringify(body.messages)).not.toContain('engagement.example.test');
});
