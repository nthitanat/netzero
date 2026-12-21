import { createLiffAsem, LIFF_ASEM_KEY } from './liffAsem';
import { fakeServer, ok } from './testServer';

const SSO_COMPLETE = 'POST /api/v1/auth/sso/complete';
const ref = letter => letter.repeat(43);
let hadCrypto, baseUrl;
beforeEach(() => {
  hadCrypto = Object.getOwnPropertyDescriptor(window, 'crypto');
  Object.defineProperty(window, 'crypto', { configurable: true, value: require('crypto').webcrypto });
  // jsdom has no TextEncoder; the website's ASEM start uses it for the PKCE challenge.
  if (!global.TextEncoder) global.TextEncoder = require('util').TextEncoder;
  baseUrl = process.env.REACT_APP_API_BASE_URL;
  process.env.REACT_APP_API_BASE_URL = 'https://api.example.test';
  window.sessionStorage.clear();
});
afterEach(() => {
  if (hadCrypto) Object.defineProperty(window, 'crypto', hadCrypto); else delete window.crypto;
  if (baseUrl === undefined) delete process.env.REACT_APP_API_BASE_URL; else process.env.REACT_APP_API_BASE_URL = baseUrl;
});

test('start uses the liff-link return target, the /liff/ callback and its own storage key', async () => {
  const assign = jest.fn();
  const asem = createLiffAsem({ enabled: true, assign, http: { post: jest.fn() } });
  await asem.start({ next: '/liff/reserve?ticket=' + ref('t') });
  const url = new URL(assign.mock.calls[0][0]);
  expect(url.origin + url.pathname).toBe('https://api.example.test/api/v1/auth/sso/asem/start');
  expect(url.searchParams.get('returnTarget')).toBe('liff-link');
  expect(url.searchParams.get('codeChallengeMethod')).toBe('S256');
  const stored = JSON.parse(window.sessionStorage.getItem(LIFF_ASEM_KEY));
  expect(LIFF_ASEM_KEY).toBe('netzero:liff-asem');
  expect(stored.redirectUri).toBe(window.location.origin + '/liff/');
  expect(stored.binding.state).toBe(url.searchParams.get('state'));
  expect(stored.next).toBe('/liff/reserve?ticket=' + ref('t'));
  expect(stored.fence).toBeUndefined();
  expect(window.sessionStorage.getItem('netzero:asem-sign-in')).toBeNull();
});

test('complete exchanges the code once for a transient pair and clears the storage', async () => {
  const server = fakeServer({ [SSO_COMPLETE]: () => ok({ accessToken: 'asem-access', refreshToken: 'asem-refresh', user: { id: 31 } }) });
  const axios = require('axios');
  const http = axios.create({ adapter: server.adapter });
  const asem = createLiffAsem({ enabled: true, assign: jest.fn(), http });
  await asem.start({ next: null });
  const { binding, verifier } = JSON.parse(window.sessionStorage.getItem(LIFF_ASEM_KEY));
  const result = await asem.complete({ code: ref('c'), state: binding.state });
  expect(result).toEqual({ pair: { accessToken: 'asem-access', refreshToken: 'asem-refresh', user: { id: 31 } }, next: null });
  expect(window.sessionStorage.getItem(LIFF_ASEM_KEY)).toBeNull();
  expect(server.calls).toEqual([{ key: SSO_COMPLETE, auth: undefined, body: {
    code: ref('c'), codeVerifier: verifier, redirectUri: window.location.origin + '/liff/', nonce: binding.nonce,
    attemptId: binding.attemptId, clientId: 'netzero-public', purpose: 'netzero_asem_session' } }]);
  await expect(asem.complete({ code: ref('c'), state: binding.state })).rejects.toThrow();
  expect(server.calls).toHaveLength(1);
});

test('complete refuses a wrong state, a malformed code or a missing start, and clears the storage', async () => {
  const http = { post: jest.fn() };
  const asem = createLiffAsem({ enabled: true, assign: jest.fn(), http });
  await expect(asem.complete({ code: ref('c'), state: ref('s') })).rejects.toThrow();
  await asem.start({ next: null });
  const { binding } = JSON.parse(window.sessionStorage.getItem(LIFF_ASEM_KEY));
  await expect(asem.complete({ code: 'short', state: binding.state })).rejects.toThrow();
  await asem.start({ next: null });
  await expect(asem.complete({ code: ref('c'), state: ref('x') })).rejects.toThrow();
  expect(window.sessionStorage.getItem(LIFF_ASEM_KEY)).toBeNull();
  expect(http.post).not.toHaveBeenCalled();
});

test('ASEM is unavailable when the website has it switched off', async () => {
  const asem = createLiffAsem({ enabled: false, assign: jest.fn(), http: { post: jest.fn() } });
  expect(asem.enabled).toBe(false);
  await expect(asem.start({ next: null })).rejects.toThrow();
});

test('the redirect URI follows the LIFF base path (R-22): /netzero/liff/ in development', async () => {
  const saved = process.env.PUBLIC_URL;
  try {
    process.env.PUBLIC_URL = '/netzero';
    window.history.pushState({}, '', '/netzero/liff/#/liff/link');
    const asem = createLiffAsem({ enabled: true, assign: jest.fn(), http: { post: jest.fn() } });
    await asem.start({ next: null });
    expect(JSON.parse(window.sessionStorage.getItem(LIFF_ASEM_KEY)).redirectUri)
      .toBe(window.location.origin + '/netzero/liff/');
  } finally {
    process.env.PUBLIC_URL = saved;
    window.history.pushState({}, '', '/');
  }
});
