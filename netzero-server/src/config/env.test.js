const KEYS = [
  'IMAGE_RETIREMENT_ENABLED',
  'PRODUCT_IMAGE_RETIREMENT_ENABLED',
  'IMAGE_METADATA_UPLOADS_ENABLED',
  'COMMUNITY_IMAGE_UPLOADS_ENABLED',
  'LINE_ASSISTANT_ENABLED',
  'LINE_LIFF_ID',
  'NETZERO_LIFF_APP_URL',
  'LINE_CHANNEL_SECRET_FILE',
  'LINE_CHANNEL_ACCESS_TOKEN_FILE',
  'LINE_LOGIN_CHANNEL_ID_FILE',
  'OPENAI_API_KEY_FILE',
  'LINE_LOG_HASH_KEY_FILE',
  'ASSISTANT_MODEL',
  'ASSISTANT_DAILY_LIMIT',
  'ASSISTANT_MAX_ACTIVE',
  'LINE_REPLY_DEADLINE_MS'
];

function load(env) {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, env);
  try {
    let config;
    jest.isolateModules(() => {
      jest.spyOn(console, 'log').mockImplementation(() => {});
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      jest.spyOn(console, 'error').mockImplementation(() => {});
      config = require('./env');
    });
    return config;
  } finally {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    jest.restoreAllMocks();
  }
}

test('image retirement is off by default for every resource', () => {
  const config = load({});
  expect(config.imageRetirementEnabled).toBe(false);
  expect(config.productImages.retirementEnabled).toBe(false);
});

test('IMAGE_RETIREMENT_ENABLED turns retirement on for products too', () => {
  const config = load({ IMAGE_RETIREMENT_ENABLED: 'true' });
  expect(config.imageRetirementEnabled).toBe(true);
  expect(config.productImages.retirementEnabled).toBe(true);
});

test('PRODUCT_IMAGE_RETIREMENT_ENABLED overrides the global switch for products', () => {
  const off = load({ IMAGE_RETIREMENT_ENABLED: 'true', PRODUCT_IMAGE_RETIREMENT_ENABLED: 'false' });
  expect(off.imageRetirementEnabled).toBe(true);
  expect(off.productImages.retirementEnabled).toBe(false);
  const on = load({ PRODUCT_IMAGE_RETIREMENT_ENABLED: 'true' });
  expect(on.imageRetirementEnabled).toBe(false);
  expect(on.productImages.retirementEnabled).toBe(true);
});

test('an empty product override (as Compose passes it) falls back to the global switch', () => {
  const config = load({ IMAGE_RETIREMENT_ENABLED: 'true', PRODUCT_IMAGE_RETIREMENT_ENABLED: '' });
  expect(config.productImages.retirementEnabled).toBe(true);
});

test('community uploads follow IMAGE_METADATA_UPLOADS_ENABLED unless their own switch is set', () => {
  expect(load({ IMAGE_METADATA_UPLOADS_ENABLED: 'true' }).communityImages.uploadsEnabled).toBe(true);
  expect(load({ IMAGE_METADATA_UPLOADS_ENABLED: 'false' }).communityImages.uploadsEnabled).toBe(
    false
  );
  const own = { IMAGE_METADATA_UPLOADS_ENABLED: 'false', COMMUNITY_IMAGE_UPLOADS_ENABLED: 'true' };
  expect(load(own).communityImages.uploadsEnabled).toBe(true);
  const off = { IMAGE_METADATA_UPLOADS_ENABLED: 'true', COMMUNITY_IMAGE_UPLOADS_ENABLED: 'false' };
  expect(load(off).communityImages.uploadsEnabled).toBe(false);
  const empty = { IMAGE_METADATA_UPLOADS_ENABLED: 'true', COMMUNITY_IMAGE_UPLOADS_ENABLED: '' };
  expect(load(empty).communityImages.uploadsEnabled).toBe(true);
});

test('community retirement follows IMAGE_RETIREMENT_ENABLED', () => {
  expect(load({}).communityImages.retirementEnabled).toBe(false);
  expect(load({ IMAGE_RETIREMENT_ENABLED: 'true' }).communityImages.retirementEnabled).toBe(true);
});

test('LINE settings default to off with the documented limits', () => {
  expect(load({}).line).toEqual({
    enabled: false,
    liffId: '',
    liffAppUrl: '',
    channelSecretFile: '',
    channelAccessTokenFile: '',
    loginChannelIdFile: '',
    openAiKeyFile: '',
    logHashKeyFile: '',
    assistantModel: '',
    assistantDailyLimit: 2000,
    assistantMaxActive: 8,
    replyDeadlineMs: 25000
  });
});

test('LINE settings read the switch strictly and treat empty values as unset', () => {
  expect(load({ LINE_ASSISTANT_ENABLED: 'true' }).line.enabled).toBe(true);
  expect(load({ LINE_ASSISTANT_ENABLED: 'false' }).line.enabled).toBe(false);
  expect(load({ LINE_ASSISTANT_ENABLED: '' }).line.enabled).toBe(false);
  for (const value of ['TRUE', '1', 'yes', ' true']) {
    expect(load({ LINE_ASSISTANT_ENABLED: value }).line.enabled).toBeNull();
  }
  const line = load({
    LINE_LIFF_ID: '1650000000-AbCdEfGh',
    NETZERO_LIFF_APP_URL: 'https://example.test/netzero/liff/',
    LINE_CHANNEL_SECRET_FILE: '/run/secrets/line-channel-secret',
    LINE_CHANNEL_ACCESS_TOKEN_FILE: '/run/secrets/line-channel-access-token',
    LINE_LOGIN_CHANNEL_ID_FILE: '/run/secrets/line-login-channel-id',
    OPENAI_API_KEY_FILE: '/run/secrets/openai-api-key',
    LINE_LOG_HASH_KEY_FILE: '/run/secrets/line-log-hash-key',
    ASSISTANT_MODEL: 'gpt-4.1-mini',
    ASSISTANT_DAILY_LIMIT: '50',
    ASSISTANT_MAX_ACTIVE: '',
    LINE_REPLY_DEADLINE_MS: '20000'
  }).line;
  expect(line).toMatchObject({
    liffId: '1650000000-AbCdEfGh',
    liffAppUrl: 'https://example.test/netzero/liff/',
    channelSecretFile: '/run/secrets/line-channel-secret',
    openAiKeyFile: '/run/secrets/openai-api-key',
    assistantModel: 'gpt-4.1-mini',
    assistantDailyLimit: 50,
    assistantMaxActive: 8,
    replyDeadlineMs: 20000
  });
});
