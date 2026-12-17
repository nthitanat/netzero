const KEYS = [
  'IMAGE_RETIREMENT_ENABLED',
  'PRODUCT_IMAGE_RETIREMENT_ENABLED',
  'IMAGE_METADATA_UPLOADS_ENABLED',
  'COMMUNITY_IMAGE_UPLOADS_ENABLED'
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
