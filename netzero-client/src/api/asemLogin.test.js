// The website's ASEM sign-in keeps its behaviour after the helpers are exported for LIFF.
const ref = letter => letter.repeat(43);
let hadCrypto, env;
beforeEach(() => {
  hadCrypto = Object.getOwnPropertyDescriptor(window, 'crypto');
  Object.defineProperty(window, 'crypto', { configurable: true, value: require('crypto').webcrypto });
  // jsdom has no TextEncoder; the website's ASEM start uses it for the PKCE challenge.
  if (!global.TextEncoder) global.TextEncoder = require('util').TextEncoder;
  env = { ...process.env };
  process.env.REACT_APP_API_BASE_URL = 'https://api.example.test';
  process.env.REACT_APP_NETZERO_ASEM_LOGIN_ENABLED = 'true';
  window.sessionStorage.clear();
});
afterEach(() => {
  if (hadCrypto) Object.defineProperty(window, 'crypto', hadCrypto); else delete window.crypto;
  process.env = env;
  jest.dontMock('./sessionCoordinator');
});

function load() {
  const fence = { expectedGeneration: 'g1', expectedAttempt: 'a1' };
  const coordinator = {
    beginSignIn: jest.fn(async () => fence),
    current: jest.fn(async () => ({ generation: 'g1', loginAttempt: 'a1' })),
    installSession: jest.fn(async () => ({}))
  };
  const authHttp = { post: jest.fn(async () => ({ data: { success: true, data: { accessToken: 'w-access', user: { id: 7 } } } })) };
  jest.doMock('./sessionCoordinator', () => ({ authHttp, sessionCoordinator: coordinator }));
  let module;
  jest.isolateModules(() => { module = require('./asemLogin'); });
  return { module, coordinator, authHttp, fence };
}

test('the website start keeps its target, redirect, fence and storage key', async () => {
  const { module, coordinator, fence } = load();
  // jsdom does not navigate; it reports "not implemented" on the console, which is silenced here.
  const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
  try { await module.startAsemLogin('/market/41'); } finally { quiet.mockRestore(); }
  const stored = JSON.parse(window.sessionStorage.getItem('netzero:asem-sign-in'));
  expect(stored.binding.returnTarget).toBe('netzero-market');
  expect(stored.redirectUri).toBe(window.location.origin + window.location.pathname);
  expect(stored.fence).toEqual(fence);
  expect(stored.destination).toBe('/market/41');
  expect(coordinator.beginSignIn).toHaveBeenCalledTimes(1);
});

test('the website completion posts the same body and installs the session', async () => {
  const { module, coordinator, authHttp, fence } = load();
  const binding = { attemptId: ref('a'), state: ref('s'), nonce: ref('n') };
  window.sessionStorage.setItem('netzero:asem-sign-in', JSON.stringify({ binding, fence, verifier: ref('v'),
    redirectUri: 'https://site.example/', destination: '/market', expiresAt: Date.now() + 60000 }));
  await expect(module.completeAsemLogin({ code: ref('c'), state: ref('s') })).resolves.toBe('/market');
  expect(authHttp.post).toHaveBeenCalledWith('/api/v1/auth/sso/complete', { code: ref('c'), codeVerifier: ref('v'),
    redirectUri: 'https://site.example/', nonce: ref('n'), attemptId: ref('a'), clientId: 'netzero-public',
    purpose: 'netzero_asem_session' });
  expect(coordinator.installSession).toHaveBeenCalledWith({ pair: { accessToken: 'w-access', user: { id: 7 } },
    user: { id: 7 }, ...fence });
});

test('the shared helpers build a binding and a secure start URL', async () => {
  const { module } = load();
  const { binding, verifier } = await module.createBinding('liff-link');
  expect(binding.returnTarget).toBe('liff-link');
  expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const url = new URL(module.startUrl(binding));
  expect(url.href.startsWith('https://api.example.test/api/v1/auth/sso/asem/start?')).toBe(true);
  expect(url.searchParams.get('state')).toBe(binding.state);
  process.env.REACT_APP_API_BASE_URL = 'http://api.example.test';
  expect(() => module.startUrl(binding)).toThrow();
});
