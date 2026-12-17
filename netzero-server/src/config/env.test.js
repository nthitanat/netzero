const KEYS = ['IMAGE_RETIREMENT_ENABLED', 'PRODUCT_IMAGE_RETIREMENT_ENABLED'];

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
