import { createLiffSession, LIFF_REFRESH_LOCK, TOO_MANY_ATTEMPTS } from './liffSession';
import { LINE, RESERVATIONS, RESERVATIONS_MY } from '../api/endpoints';

const buyer = { id: 7, role: 'user' };
const pair = (label, accessTokenExpiresAt) => ({
  token: label + '-access', accessToken: label + '-access', refreshToken: label + '-refresh',
  accessTokenExpiresAt, refreshTokenExpiresAt: 9000, sessionId: 's'.repeat(43), tokenType: 'Bearer', user: buyer
});
const SESSION = 'POST ' + LINE.SESSION;
const REFRESH = 'POST /api/v1/auth/refresh';
const MY = 'GET ' + RESERVATIONS_MY;

function fakeServer(handlers) {
  const calls = [];
  const adapter = async config => {
    const key = config.method.toUpperCase() + ' ' + config.url;
    const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
    const auth = config.headers?.get ? config.headers.get('Authorization') : config.headers?.Authorization;
    calls.push({ key, body, auth });
    const [status, data] = handlers[key] ? handlers[key]({ body, auth }) : [404, { code: 'NOT_FOUND' }];
    if (status >= 400) {
      throw Object.assign(new Error('Request failed'), { config, request: {},
        response: { status, data, config, headers: {} } });
    }
    return { status, data, statusText: 'OK', headers: {}, config };
  };
  return { adapter, calls, count: key => calls.filter(call => call.key === key).length };
}
function setup(handlers, extra = {}) {
  const server = fakeServer(handlers);
  let clock = 1000, counter = 0;
  const sdk = { idToken: jest.fn().mockResolvedValue('line-id-token') };
  const liff = createLiffSession({ sdk, adapter: server.adapter, id: () => 'gen-' + ++counter,
    now: () => clock, ...extra });
  return { ...liff, server, sdk, setClock: value => { clock = value; } };
}
const ok = data => [200, { success: true, data }];
// Like the server: a request without a bearer token is refused.
const signedIn = data => ({ auth }) => (auth ? ok(data) : [401, { code: 'UNAUTHORIZED' }]);
const sessions = (...pairs) => {
  let index = 0;
  return () => ok(pairs[Math.min(index++, pairs.length - 1)]);
};

test('needs-account on ACCOUNT_LINK_REQUIRED', async () => {
  const liff = setup({ [SESSION]: () => [409, { success: false, code: 'ACCOUNT_LINK_REQUIRED', message: 'x' }] });
  await expect(liff.signInWithLine()).resolves.toEqual({ status: 'needs-account' });
  expect(liff.server.calls[0].body).toEqual({ idToken: 'line-id-token' });
  expect((await liff.coordinator.current()).pair).toBeNull();
});

test('signs in with LINE once per page and reuses the in-memory session', async () => {
  const liff = setup({ [SESSION]: sessions(pair('first', 5000)), [MY]: () => ok([]) });
  const results = await Promise.all([liff.signInWithLine(), liff.signInWithLine()]);
  expect(results).toEqual([{ status: 'signed-in' }, { status: 'signed-in' }]);
  await liff.signInWithLine();
  await liff.http.get(RESERVATIONS_MY);
  await liff.http.get(RESERVATIONS_MY);
  expect(liff.server.count(SESSION)).toBe(1);
  expect(liff.server.calls.filter(call => call.key === MY).map(call => call.auth))
    .toEqual(['Bearer first-access', 'Bearer first-access']);
});

test('expired access renews through the normal refresh route under the LIFF lock', async () => {
  const names = [];
  const locks = { request: (name, work) => { names.push(name); return work(); } };
  const liff = setup({ [SESSION]: sessions(pair('first', 1500)),
    [REFRESH]: ({ body }) => (body.refreshToken === 'first-refresh' ? ok(pair('next', 2500)) : [401, {}]),
    [MY]: () => ok([]) }, { locks });
  await liff.signInWithLine();
  liff.setClock(1600);
  await liff.http.get(RESERVATIONS_MY);
  expect(names).toEqual([LIFF_REFRESH_LOCK]);
  expect(LIFF_REFRESH_LOCK).toBe('netzero:liff-refresh');
  expect(liff.server.count(SESSION)).toBe(1);
  expect(liff.server.calls.find(call => call.key === MY).auth).toBe('Bearer next-access');
});

test('failed refresh re-runs LINE sign-in once, not in a loop', async () => {
  const liff = setup({ [SESSION]: sessions(pair('first', 1500), pair('second', 2500), pair('third', 9000)),
    [REFRESH]: () => [401, { code: 'REAUTHENTICATION_REQUIRED' }], [MY]: signedIn(['row']) });
  await liff.signInWithLine();
  liff.setClock(1600);
  await expect(liff.http.get(RESERVATIONS_MY)).resolves.toMatchObject({ data: { data: ['row'] } });
  expect(liff.server.count(SESSION)).toBe(2);
  expect(liff.server.calls.filter(call => call.key === MY).map(call => call.auth)).toEqual(['Bearer second-access']);

  liff.setClock(2600);
  await expect(liff.http.get(RESERVATIONS_MY)).rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED' });
  await expect(liff.http.get(RESERVATIONS_MY)).rejects.toBeTruthy();
  expect(liff.server.count(SESSION)).toBe(2);
});

test('a rejected read re-signs in once and is sent again with the new session', async () => {
  const liff = setup({ [SESSION]: sessions(pair('first', 5000), pair('second', 5000)),
    [REFRESH]: () => [401, { code: 'REAUTHENTICATION_REQUIRED' }],
    [MY]: ({ auth }) => (auth === 'Bearer second-access' ? ok(['row']) : [401, { code: 'INVALID_TOKEN' }]) });
  await liff.signInWithLine();
  await expect(liff.http.get(RESERVATIONS_MY)).resolves.toMatchObject({ data: { data: ['row'] } });
  expect(liff.server.count(SESSION)).toBe(2);
});

test('a write refused for sign-in renews by refresh first, without LINE sign-in, and is not resent', async () => {
  const liff = setup({ [SESSION]: sessions(pair('first', 5000), pair('second', 5000)),
    [REFRESH]: ({ body }) => (body.refreshToken === 'first-refresh' ? ok(pair('next', 5000)) : [401, {}]),
    ['POST ' + RESERVATIONS]: ({ auth }) => (auth === 'Bearer next-access' ? ok({ id: 1 }) : [401, {}]) });
  await liff.signInWithLine();
  await expect(liff.http.post(RESERVATIONS, { productId: 1 })).rejects.toMatchObject({ response: { status: 401 } });
  expect(liff.server.count('POST ' + RESERVATIONS)).toBe(1);
  expect(liff.server.count(REFRESH)).toBe(1);
  expect(liff.server.count(SESSION)).toBe(1);
  await expect(liff.http.post(RESERVATIONS, { productId: 1 })).resolves.toMatchObject({ data: { data: { id: 1 } } });
  expect(liff.server.count('POST ' + RESERVATIONS)).toBe(2);
});

test('a refused write falls back to one LINE sign-in only when refresh fails, and is not resent', async () => {
  const liff = setup({ [SESSION]: sessions(pair('first', 5000), pair('second', 5000)),
    [REFRESH]: () => [401, { code: 'REAUTHENTICATION_REQUIRED' }],
    ['POST ' + RESERVATIONS]: ({ auth }) => (auth === 'Bearer second-access' ? ok({ id: 1 }) : [401, {}]) });
  await liff.signInWithLine();
  await expect(liff.http.post(RESERVATIONS, { productId: 1 })).rejects.toMatchObject({ response: { status: 401 } });
  expect(liff.server.calls.map(call => call.key)).toEqual([SESSION, 'POST ' + RESERVATIONS, REFRESH, SESSION]);
  await expect(liff.http.post(RESERVATIONS, { productId: 1 })).resolves.toMatchObject({ data: { data: { id: 1 } } });
  expect(liff.server.count('POST ' + RESERVATIONS)).toBe(2);
});

test('429 AUTH_OVERLOADED is never retried and says to wait', async () => {
  const liff = setup({ [SESSION]: () => [429, { success: false, code: 'AUTH_OVERLOADED', message: 'busy' }] });
  const failure = await liff.signInWithLine().catch(error => error);
  expect(failure).toMatchObject({ code: 'AUTH_OVERLOADED', message: TOO_MANY_ATTEMPTS });
  expect(TOO_MANY_ATTEMPTS).toBe('Too many attempts. Please try again in a few minutes.');
  expect(JSON.stringify(failure)).not.toContain('line-id-token');
  expect(failure.config).toBeUndefined();
  expect(liff.server.count(SESSION)).toBe(1);
});

test('429 during automatic re-sign-in is not retried', async () => {
  let first = true;
  const liff = setup({
    [SESSION]: () => {
      if (first) { first = false; return ok(pair('first', 1500)); }
      return [429, { code: 'AUTH_OVERLOADED' }];
    },
    [REFRESH]: () => [401, {}], [MY]: signedIn([]) });
  await liff.signInWithLine();
  liff.setClock(1600);
  await expect(liff.http.get(RESERVATIONS_MY)).rejects.toMatchObject({ code: 'AUTH_OVERLOADED' });
  await expect(liff.http.get(RESERVATIONS_MY)).rejects.toBeTruthy();
  expect(liff.server.count(SESSION)).toBe(2);
  expect(liff.server.calls.filter(call => call.key === MY && call.auth)).toEqual([]);
});

test('LIFF tokens never reach IndexedDB', async () => {
  const open = jest.fn(() => { throw new Error('IndexedDB must not be opened'); });
  const original = Object.getOwnPropertyDescriptor(window, 'indexedDB');
  Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open } });
  try {
    let isolated;
    jest.isolateModules(() => { isolated = require('./liffSession'); });
    const server = fakeServer({ [SESSION]: sessions(pair('first', 1500)),
      [REFRESH]: () => ok(pair('next', 9000)), [MY]: () => ok([]) });
    let clock = 1000, counter = 0;
    const liff = isolated.createLiffSession({ sdk: { idToken: async () => 'line-id-token' },
      adapter: server.adapter, id: () => 'g' + ++counter, now: () => clock });
    await liff.signInWithLine();
    clock = 1600;
    await liff.http.get(RESERVATIONS_MY);
    await liff.coordinator.signOut();
    expect(isolated.liffCoordinator).toBeDefined();
    expect(open).not.toHaveBeenCalled();
  } finally {
    if (original) Object.defineProperty(window, 'indexedDB', original);
    else delete window.indexedDB;
  }
});

test('opening LIFF leaves the website session unchanged', async () => {
  // jsdom has no Web Crypto; the website coordinator needs it for its ids.
  const hadCrypto = Object.getOwnPropertyDescriptor(window, 'crypto');
  Object.defineProperty(window, 'crypto', { configurable: true, value: require('crypto').webcrypto });
  const { sessionCoordinator } = require('../api/sessionCoordinator');
  const attempt = await sessionCoordinator.beginSignIn();
  await sessionCoordinator.installSession({ pair: { ...pair('website', 4102444800), refreshTokenExpiresAt: 4102444900 }, user: buyer, ...attempt });
  const before = await sessionCoordinator.current();
  const setItem = jest.spyOn(Storage.prototype, 'setItem');
  try {
    const liff = setup({ [SESSION]: sessions(pair('liff', 1500)), [REFRESH]: () => ok(pair('liffnext', 9000)),
      [MY]: () => ok([]) });
    await liff.signInWithLine();
    liff.setClock(1600);
    await liff.http.get(RESERVATIONS_MY);
    await liff.coordinator.signOut();
    expect(liff.server.calls.find(call => call.key === MY).auth).toBe('Bearer liffnext-access');
    expect(setItem).not.toHaveBeenCalled();
  } finally {
    setItem.mockRestore();
    if (hadCrypto) Object.defineProperty(window, 'crypto', hadCrypto);
    else delete window.crypto;
  }
  const after = await sessionCoordinator.current();
  expect(after).toBe(before);
  expect(after.pair.accessToken).toBe('website-access');
});

test('after a connect or undo the page forgets its LINE session without a logout call and signs in again', async () => {
  const liff = setup({ [SESSION]: sessions(pair('auto', 5000), pair('connected', 5000)), [MY]: signedIn([]) });
  await liff.signInWithLine();
  await expect(liff.renewLineSession()).resolves.toEqual({ status: 'signed-in' });
  expect(liff.server.count(SESSION)).toBe(2);
  expect(liff.server.count('POST /api/v1/auth/logout')).toBe(0);
  expect((await liff.coordinator.current()).pair.accessToken).toBe('connected-access');
  await liff.forgetLineSession();
  expect((await liff.coordinator.current()).pair).toBeNull();
  expect(liff.server.count('POST /api/v1/auth/logout')).toBe(0);
});

test('creating an account sends only the contact details that were filled in', async () => {
  const ACCOUNT = 'POST ' + LINE.ACCOUNT;
  const bodyFor = async contact => {
    const liff = setup({ [ACCOUNT]: () => ok(pair('first', 5000)) });
    await expect(liff.createLineAccount(contact)).resolves.toEqual({ status: 'signed-in' });
    return liff.server.calls[0].body;
  };
  expect(await bodyFor()).toEqual({ idToken: 'line-id-token' });
  expect(await bodyFor({ phoneNumber: '', address: '', contactLineId: '' })).toEqual({ idToken: 'line-id-token' });
  expect(await bodyFor({ phoneNumber: '081', address: '', contactLineId: '' }))
    .toEqual({ idToken: 'line-id-token', contact: { phoneNumber: '081' } });
});
