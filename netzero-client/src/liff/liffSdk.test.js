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
    isInClient: jest.fn(() => true)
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

test('not logged in starts LINE login and never resolves', async () => {
  await sdk.init('2000000000-abcdefgh');
  liff.isLoggedIn.mockReturnValueOnce(false);
  expect(await pending(sdk.idToken())).toBe('pending');
  expect(liff.login).toHaveBeenCalledWith({ redirectUri: window.location.href });
});

test('freshIdToken re-runs login when the token is older than the limit', async () => {
  await sdk.init('2000000000-abcdefgh');
  await expect(sdk.freshIdToken({ now: () => 1300 })).resolves.toBe('line-id-token');
  expect(liff.login).not.toHaveBeenCalled();
  expect(await pending(sdk.freshIdToken({ now: () => 1301 }))).toBe('pending');
  expect(liff.login).toHaveBeenCalledTimes(1);
  expect(await pending(sdk.freshIdToken({ maxAgeSeconds: 60, now: () => 1061 }))).toBe('pending');
});

test('messages and close go through the SDK', async () => {
  await sdk.init('2000000000-abcdefgh');
  await sdk.sendMessages([{ type: 'text', text: 'Reserved' }]);
  sdk.close();
  expect(liff.sendMessages).toHaveBeenCalledWith([{ type: 'text', text: 'Reserved' }]);
  expect(liff.closeWindow).toHaveBeenCalled();
});
