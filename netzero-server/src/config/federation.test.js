const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

jest.mock('mysql2/promise', () => ({ createPool: jest.fn(() => ({})) }));
jest.mock('./authProfiles', () => ({ getAuthProfiles: () => ({ access: { issuer: 'issuer' } }) }));
jest.mock('../services/SessionService', () => ({ createSessionService: () => ({}) }));
jest.mock('../security/passwordWorker', () => ({ createHostedPasswordHasher: () => ({}) }));
jest.mock('../models/AuthClient', () => ({ createAuthClients: () => ({}), CLIENT_ID: 'glocal' }));
jest.mock('../services/AsemLoginService', () => ({ createAsemLoginService: () => ({}) }));
jest.mock('../services/AsemBreaker', () => ({ createAsemBreaker: () => ({}) }));
jest.mock('../adapters/asemIdentityAdapter', () => ({ createAsemIdentityAdapter: () => ({}) }));
jest.mock('../services/LocalHandoffService', () => ({
  createLocalHandoffService: jest.fn(() => ({ operations: { cleanup: jest.fn() } }))
}));

const STANDALONE = 'https://netzero.example.test/netzero/';
let dir;
let env;

function load() {
  let federation;
  let handoffFactory;
  jest.isolateModules(() => {
    federation = require('./federation');
    handoffFactory = require('../services/LocalHandoffService').createLocalHandoffService;
  });
  return { federation, handoffFactory };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'federation-test-'));
  const secretFile = (name) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, randomBytes(32).toString('base64url'));
    return file;
  };
  env = {
    LOCAL_REFRESH_ENABLED: 'true',
    ASEM_SSO_ENABLED: 'true',
    NETZERO_AUTH_EXTERNAL_BASE_URL: 'https://netzero.example.test/netzero-api',
    NETZERO_AUTH_OPERATION_KEY_FILE: secretFile('operation'),
    NETZERO_SSO_VERIFIER_KEY_FILE: secretFile('verifier'),
    ASEM_SSO_CLIENT_SECRET_FILE: secretFile('client'),
    ASEM_SSO_EXTERNAL_BASE_URL: 'https://asem.example.test/',
    NETZERO_STANDALONE_APP_URL: STANDALONE
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('LIFF ASEM return callback', () => {
  it('passes a valid NETZERO_LIFF_APP_URL as liffCallback', () => {
    env.NETZERO_LIFF_APP_URL = 'https://netzero.example.test/netzero/liff/';
    const { federation, handoffFactory } = load();
    const logger = { warn: jest.fn(), log: jest.fn() };
    expect(federation.getFederationRuntime(env, logger)).not.toBeNull();
    expect(handoffFactory.mock.calls[0][0]).toMatchObject({
      standaloneCallback: STANDALONE,
      liffCallback: 'https://netzero.example.test/netzero/liff/'
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('leaves liffCallback undefined, with no log line, when the setting is absent', () => {
    const { federation, handoffFactory } = load();
    const logger = { warn: jest.fn(), log: jest.fn() };
    expect(federation.getFederationRuntime(env, logger)).not.toBeNull();
    expect(handoffFactory.mock.calls[0][0].liffCallback).toBeUndefined();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.log).not.toHaveBeenCalled();
  });

  it.each([
    'http://netzero.example.test/netzero/liff/',
    'https://netzero.example.test/netzero/',
    'https://user:pass@netzero.example.test/netzero/liff/',
    'not a url'
  ])('an invalid value disables only the LIFF return with one log line: %s', (value) => {
    env.NETZERO_LIFF_APP_URL = value;
    const { federation, handoffFactory } = load();
    const logger = { warn: jest.fn(), log: jest.fn() };
    const runtime = federation.getFederationRuntime(env, logger);
    expect(runtime).not.toBeNull();
    expect(handoffFactory.mock.calls[0][0]).toMatchObject({ standaloneCallback: STANDALONE });
    expect(handoffFactory.mock.calls[0][0].liffCallback).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('LIFF ASEM return disabled');
    expect(logger.log).not.toHaveBeenCalled();
  });
});
