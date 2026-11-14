const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateKeyPairSync } = require('node:crypto');

let directory;
let env;
beforeAll(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'netzero-profile-test-'));
  env = { NODE_ENV: 'test', JWT_ISSUER: 'urn:netzero:test', LOCAL_REFRESH_ENABLED: 'true' };
  for (const purpose of ['ACCESS', 'REFRESH']) {
    const pair = generateKeyPairSync('rsa', { modulusLength: 3072 });
    const kid = purpose.toLowerCase() + '-1';
    env[`JWT_${purpose}_KID`] = kid;
    env[`JWT_${purpose}_PRIVATE_KEY_FILE`] = path.join(directory, `${kid}.pem`);
    env[`JWT_${purpose}_VERIFY_KEYS_FILE`] = path.join(directory, `${kid}.json`);
    fs.writeFileSync(env[`JWT_${purpose}_PRIVATE_KEY_FILE`], pair.privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
    fs.writeFileSync(env[`JWT_${purpose}_VERIFY_KEYS_FILE`], JSON.stringify([{ kid, pem: pair.publicKey.export({ format: 'pem', type: 'spki' }) }]));
  }
});
afterAll(() => { fs.rmSync(directory, { recursive: true, force: true }); });
const load = values => require('./authProfiles').loadAuthProfiles({ env: values });
test('loads separate access and refresh profiles without sharing private verification material', () => {
  const result = load(env);
  expect(result.access.tokenUse).toBe('access');
  expect(result.refresh.tokenUse).toBe('refresh');
  expect(result.access.signer.key.type).toBe('private');
});
test('fails readiness for missing keys instead of using a secret fallback', () => {
  const loader = require('./authProfiles');
  expect(() => loader.loadAuthProfiles({ env: { NODE_ENV: 'production' } })).toThrow();
});
test('refuses to give one key access and refresh purposes', () => {
  const duplicate = { ...env, JWT_REFRESH_KID: env.JWT_ACCESS_KID,
    JWT_REFRESH_PRIVATE_KEY_FILE: env.JWT_ACCESS_PRIVATE_KEY_FILE,
    JWT_REFRESH_VERIFY_KEYS_FILE: env.JWT_ACCESS_VERIFY_KEYS_FILE };
  const loader = require('./authProfiles');
  expect(() => loader.loadAuthProfiles({ env: duplicate })).toThrow();
});
test('verification-only staging needs no issuer private key or optional refresh configuration', () => {
  const result = load({ NODE_ENV: 'test', JWT_ISSUER: env.JWT_ISSUER,
    JWT_ACCESS_VERIFY_KEYS_FILE: env.JWT_ACCESS_VERIFY_KEYS_FILE });
  expect(result.access.signer).toBeUndefined();
  expect(result.refresh).toBeNull();
});
