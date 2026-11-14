const { generateKeyPairSync } = require('node:crypto');
const { createJwtProfile, issueAccessToken } = require('../security/jwtProfile');
let profiles;
beforeAll(() => {
  profiles = {};
  for (const tokenUse of ['access', 'refresh']) {
    const pair = generateKeyPairSync('rsa', { modulusLength: 3072 });
    profiles[tokenUse] = createJwtProfile({ issuer: 'urn:netzero:test', audience: tokenUse === 'access' ? 'netzero-api' : 'netzero-refresh',
      tokenUse, verificationKeys: { [tokenUse]: pair.publicKey }, signingKey: { kid: tokenUse, key: pair.privateKey } });
  }
});
test('an access token cannot enter the refresh transaction', async () => {
  const withTransaction = jest.fn();
  const service = require('./SessionService').createSessionService({ profiles, withTransaction,
    clock: () => 1800000000 });
  const token = issueAccessToken({ actor: { userId: 7, email: 'buyer@example.test', role: 'user' },
    session: { id: Buffer.alloc(32, 1).toString('base64url'), clientId: 'netzero-public', credentialGeneration: 0 },
    profile: profiles.access, nowSeconds: 1800000000 });
  await expect(service.rotate({ refreshToken: token })).rejects.toMatchObject({ code: 'INVALID_GRANT' });
  expect(withTransaction).not.toHaveBeenCalled();
});
test('disabled local renewal fails closed without querying optional storage', async () => {
  const withTransaction = jest.fn();
  const service = require('./SessionService').createSessionService({ profiles: { access: profiles.access, refresh: null }, withTransaction });
  await expect(service.issue({ user: { userId: 7 }, clientId: 'netzero-public', expectedCredentialGeneration: 0 }))
    .rejects.toMatchObject({ code: 'AUTH_NOT_READY' });
  expect(withTransaction).not.toHaveBeenCalled();
});
