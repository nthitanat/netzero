jest.mock('@line/liff', () => ({
  __esModule: true,
  default: {
    init: jest.fn(() => Promise.resolve()),
    isLoggedIn: jest.fn(() => true),
    login: jest.fn(),
    getIDToken: jest.fn(() => 'line-id-token'),
    getDecodedIDToken: jest.fn(() => ({ iat: 1000, exp: 4600, sub: 'U1' })),
    sendMessages: jest.fn(() => Promise.resolve()),
    closeWindow: jest.fn(),
    isInClient: jest.fn(() => true),
    openWindow: jest.fn(),
    getContext: jest.fn()
  }
}));

const liff = require('@line/liff').default;
const sdk = require('./liffSdk');
const pending = promise => Promise.race([promise.then(() => 'settled', () => 'settled'),
  new Promise(resolve => setTimeout(() => resolve('pending'), 20))]);

// react-scripts resets mock implementations before each test.
beforeEach(() => {
  liff.init.mockResolvedValue(undefined);
  liff.isLoggedIn.mockReturnValue(true);
  liff.getIDToken.mockReturnValue('line-id-token');
  liff.getDecodedIDToken.mockReturnValue({ iat: 1000, exp: 4600, sub: 'U1' });
  liff.sendMessages.mockResolvedValue(undefined);
  liff.isInClient.mockReturnValue(true);
});

test('the SDK is used only after init with the configured LIFF id', async () => {
  await expect(sdk.idToken()).rejects.toThrow('LIFF is not ready');
  await sdk.init('2000000000-abcdefgh');
  await sdk.init('2000000000-abcdefgh');
  expect(liff.init).toHaveBeenCalledTimes(1);
  expect(liff.init).toHaveBeenCalledWith({ liffId: '2000000000-abcdefgh' });
  await expect(sdk.idToken()).resolves.toBe('line-id-token');
  expect(sdk.isInClient()).toBe(true);
});

test('a missing LIFF id refuses to start', async () => {
  jest.isolateModules(() => {
    const fresh = require('./liffSdk');
    expect(() => fresh.init('')).toThrow('Open this page from LINE');
  });
});

test('not logged in starts LINE login and waits while the page leaves', async () => {
  await sdk.init('2000000000-abcdefgh');
  liff.isLoggedIn.mockReturnValueOnce(false);
  expect(await pending(sdk.idToken())).toBe('pending');
  expect(liff.login).toHaveBeenCalledWith({ redirectUri: window.location.href });
});

test('idToken rejects with LINE_SIGN_IN_UNFINISHED when login does not leave the page', async () => {
  await sdk.init('2000000000-abcdefgh');
  jest.useFakeTimers();
  try {
    liff.isLoggedIn.mockReturnValue(false);
    const outcome = sdk.idToken().then(() => 'resolved', error => error);
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(liff.login).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(sdk.LOGIN_TIMEOUT_MS - 1);
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    jest.advanceTimersByTime(1);
    const error = await outcome;
    expect(sdk.LOGIN_TIMEOUT_MS).toBe(10000);
    expect(error).toMatchObject({ code: 'LINE_SIGN_IN_UNFINISHED',
      message: "LINE sign-in didn't finish. Close this page and open it again from LINE." });
  } finally { jest.useRealTimers(); }
});

test('freshIdToken re-runs login when the token is older than the limit, with the same timeout', async () => {
  await sdk.init('2000000000-abcdefgh');
  await expect(sdk.freshIdToken({ now: () => 1300 })).resolves.toBe('line-id-token');
  expect(liff.login).not.toHaveBeenCalled();
  expect(await pending(sdk.freshIdToken({ now: () => 1301 }))).toBe('pending');
  expect(liff.login).toHaveBeenCalledTimes(1);
  expect(await pending(sdk.freshIdToken({ maxAgeSeconds: 60, now: () => 1061 }))).toBe('pending');
  jest.useFakeTimers();
  try {
    const outcome = sdk.freshIdToken({ now: () => 9999 }).then(() => 'resolved', error => error);
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    jest.advanceTimersByTime(sdk.LOGIN_TIMEOUT_MS);
    await expect(outcome).resolves.toMatchObject({ code: 'LINE_SIGN_IN_UNFINISHED' });
  } finally { jest.useRealTimers(); }
});

test('messages and close go through the SDK', async () => {
  await sdk.init('2000000000-abcdefgh');
  await sdk.sendMessages([{ type: 'text', text: 'Reserved' }]);
  sdk.close();
  expect(liff.sendMessages).toHaveBeenCalledWith([{ type: 'text', text: 'Reserved' }]);
  expect(liff.closeWindow).toHaveBeenCalled();
});

test('openInBrowser opens the page in the external browser', () => {
  sdk.openInBrowser('https://site.example/liff/#/liff/link');
  expect(liff.openWindow).toHaveBeenCalledWith({ url: 'https://site.example/liff/#/liff/link', external: true });
});

test('context passes through LIFF\'s chat context', () => {
  liff.getContext.mockReturnValue({ type: 'group', groupId: 'C1' });
  expect(sdk.context()).toEqual({ type: 'group', groupId: 'C1' });
  liff.getContext.mockReturnValue(null);
  expect(sdk.context()).toBeNull();
});
