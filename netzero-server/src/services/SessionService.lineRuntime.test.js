// getSessionService() must consult config/lineRuntime.checkLineRefresh for LINE sessions.
const { generateKeyPairSync } = require('node:crypto');
const { createJwtProfile } = require('../security/jwtProfile');

const mockState = {
  profiles: null,
  sessions: new Map(),
  tokens: new Map(),
  tx: { execute: jest.fn() }
};
jest.mock('../config/lineRuntime', () => ({ checkLineRefresh: jest.fn(async () => false) }));
jest.mock('../config/authProfiles', () => ({ getAuthProfiles: () => mockState.profiles }));
jest.mock('../config/database', () => ({ withTransaction: async (fn) => fn(mockState.tx) }));
jest.mock('../config/federation', () => ({ getFederationRuntime: () => null }));
jest.mock('../models/User', () => ({
  lockAuthState: async ({ userId }) => ({
    userId,
    email: 'buyer@example.test',
    role: 'user',
    isActive: true,
    credentialGeneration: 0
  })
}));
jest.mock('../models/AuthSession', () => ({
  insert: async ({ session }) => {
    mockState.sessions.set(session.id, {
      ...session,
      revokedAt: null,
      generationExceptionHash: null
    });
  },
  findForUpdate: async ({ sessionId }) => mockState.sessions.get(sessionId) || null,
  revoke: async ({ sessionId, now }) => {
    mockState.sessions.get(sessionId).revokedAt = now;
    return true;
  },
  advanceIdle: async ({ sessionId, idleExpiresAt }) => {
    mockState.sessions.get(sessionId).idleExpiresAt = idleExpiresAt;
    return true;
  },
  revokeForUserClient: async () => 0
}));
jest.mock('../models/RefreshToken', () => ({
  insert: async ({ token }) => {
    mockState.tokens.set(token.hash, { ...token, consumedAt: null });
  },
  findForUpdate: async ({ tokenHash }) => mockState.tokens.get(tokenHash) || null,
  consume: async ({ tokenHash, now }) => {
    mockState.tokens.get(tokenHash).consumedAt = now;
    return true;
  }
}));

beforeAll(() => {
  mockState.profiles = {};
  for (const tokenUse of ['access', 'refresh']) {
    const pair = generateKeyPairSync('rsa', { modulusLength: 3072 });
    mockState.profiles[tokenUse] = createJwtProfile({
      issuer: 'urn:netzero:test',
      audience: tokenUse === 'access' ? 'netzero-api' : 'netzero-refresh',
      tokenUse,
      verificationKeys: { [tokenUse]: pair.publicKey },
      signingKey: { kid: tokenUse, key: pair.privateKey }
    });
  }
});

test('the shared session service asks lineRuntime before renewing a LINE session', async () => {
  const lineRuntime = require('../config/lineRuntime');
  const service = require('./SessionService').getSessionService();
  const pair = await service.issue({
    user: { userId: 7 },
    clientId: 'netzero-line-liff',
    expectedCredentialGeneration: 0
  });
  await expect(service.rotate({ refreshToken: pair.refreshToken })).rejects.toMatchObject({
    code: 'REAUTHENTICATION_REQUIRED'
  });
  expect(lineRuntime.checkLineRefresh).toHaveBeenCalledWith({
    clientId: 'netzero-line-liff',
    userId: 7,
    tx: mockState.tx
  });

  lineRuntime.checkLineRefresh.mockResolvedValueOnce(true);
  const rotated = await service.rotate({ refreshToken: pair.refreshToken });
  expect(rotated.sessionId).toBe(pair.sessionId);
  expect(lineRuntime.checkLineRefresh).toHaveBeenCalledTimes(2);
});

test('the shared session service does not ask lineRuntime for website sessions', async () => {
  const lineRuntime = require('../config/lineRuntime');
  lineRuntime.checkLineRefresh.mockClear();
  const service = require('./SessionService').getSessionService();
  const pair = await service.issue({
    user: { userId: 8 },
    clientId: 'netzero-public',
    expectedCredentialGeneration: 0
  });
  await service.rotate({ refreshToken: pair.refreshToken });
  expect(lineRuntime.checkLineRefresh).not.toHaveBeenCalled();
});
