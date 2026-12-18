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

const NOW = 1800000000;
function sessionStores() {
  const sessions = new Map();
  const tokens = new Map();
  return {
    sessions,
    tokens,
    sessionModel: {
      insert: async ({ session }) => { sessions.set(session.id, { ...session, revokedAt: null, generationExceptionHash: null }); },
      findForUpdate: async ({ sessionId }) => sessions.get(sessionId) || null,
      revoke: async ({ sessionId, now }) => { sessions.get(sessionId).revokedAt = now; return true; },
      advanceIdle: async ({ sessionId, idleExpiresAt }) => { sessions.get(sessionId).idleExpiresAt = idleExpiresAt; return true; },
      revokeForUserClient: async ({ userId, clientId, now }) => {
        let count = 0;
        for (const session of sessions.values()) {
          if (session.userId === userId && session.clientId === clientId && session.revokedAt === null) {
            session.revokedAt = now;
            count += 1;
          }
        }
        return count;
      }
    },
    refreshModel: {
      insert: jest.fn(async ({ token }) => { tokens.set(token.hash, { ...token, consumedAt: null }); }),
      findForUpdate: async ({ tokenHash }) => tokens.get(tokenHash) || null,
      consume: async ({ tokenHash, now }) => { tokens.get(tokenHash).consumedAt = now; return true; }
    }
  };
}
function lineService(options = {}) {
  const stores = sessionStores();
  const tx = { execute: jest.fn() };
  const users = { lockAuthState: async ({ userId }) =>
    ({ userId, email: 'buyer@example.test', role: 'user', isActive: true, credentialGeneration: 0 }) };
  const service = require('./SessionService').createSessionService({ profiles, users,
    withTransaction: async fn => fn(tx), sessions: stores.sessionModel, refreshTokens: stores.refreshModel,
    clock: () => NOW, ...options });
  return { service, stores, tx };
}
const issueFor = (service, clientId) =>
  service.issue({ user: { userId: 7 }, clientId, expectedCredentialGeneration: 0 });

test('line client refreshes without a proof', async () => {
  const refreshEligibility = jest.fn(async () => true);
  const { service, stores, tx } = lineService({ refreshEligibility });
  const pair = await issueFor(service, 'netzero-line-liff');
  const rotated = await service.rotate({ refreshToken: pair.refreshToken });
  expect(rotated.sessionId).toBe(pair.sessionId);
  expect(rotated.refreshToken).not.toBe(pair.refreshToken);
  expect(refreshEligibility).toHaveBeenCalledWith({ clientId: 'netzero-line-liff', userId: 7, tx });
  expect(stores.refreshModel.insert).toHaveBeenCalledTimes(2);
});
test('line refresh is refused when refreshEligibility returns false', async () => {
  const refreshEligibility = jest.fn(async () => false);
  const { service, stores } = lineService({ refreshEligibility });
  const pair = await issueFor(service, 'netzero-line-liff');
  await expect(service.rotate({ refreshToken: pair.refreshToken }))
    .rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED' });
  expect(refreshEligibility).toHaveBeenCalledTimes(1);
  expect(stores.refreshModel.insert).toHaveBeenCalledTimes(1);
  expect([...stores.tokens.values()].every(token => token.consumedAt === null)).toBe(true);
});
test('line refresh is refused when refreshEligibility returns a truthy non-boolean', async () => {
  const { service, stores } = lineService({ refreshEligibility: async () => 'yes' });
  const pair = await issueFor(service, 'netzero-line-liff');
  await expect(service.rotate({ refreshToken: pair.refreshToken }))
    .rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED' });
  expect(stores.refreshModel.insert).toHaveBeenCalledTimes(1);
});
test('line refresh is refused when no refreshEligibility is configured', async () => {
  const { service, stores } = lineService();
  const pair = await issueFor(service, 'netzero-line-liff');
  await expect(service.rotate({ refreshToken: pair.refreshToken }))
    .rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED' });
  expect(stores.refreshModel.insert).toHaveBeenCalledTimes(1);
});
test('public refresh never calls refreshEligibility', async () => {
  const refreshEligibility = jest.fn(async () => false);
  const { service } = lineService({ refreshEligibility });
  const pair = await issueFor(service, 'netzero-public');
  const rotated = await service.rotate({ refreshToken: pair.refreshToken });
  expect(rotated.sessionId).toBe(pair.sessionId);
  expect(refreshEligibility).not.toHaveBeenCalled();
});
test('line refresh of a revoked session is refused before refreshEligibility runs', async () => {
  const refreshEligibility = jest.fn(async () => true);
  const { service, stores } = lineService({ refreshEligibility });
  const pair = await issueFor(service, 'netzero-line-liff');
  stores.sessions.get(pair.sessionId).revokedAt = NOW;
  await expect(service.rotate({ refreshToken: pair.refreshToken }))
    .rejects.toMatchObject({ code: 'REAUTHENTICATION_REQUIRED' });
  expect(refreshEligibility).not.toHaveBeenCalled();
});
test('revokeClientSessions revokes only that client', async () => {
  const { service, stores, tx } = lineService();
  const line = await issueFor(service, 'netzero-line-liff');
  const lineAgain = await issueFor(service, 'netzero-line-liff');
  const web = await issueFor(service, 'netzero-public');
  await expect(service.revokeClientSessions({ userId: 7, clientId: 'netzero-line-liff', tx })).resolves.toBe(2);
  expect(stores.sessions.get(line.sessionId).revokedAt).toBe(NOW);
  expect(stores.sessions.get(lineAgain.sessionId).revokedAt).toBe(NOW);
  expect(stores.sessions.get(web.sessionId).revokedAt).toBeNull();
});
test('AuthSession.revokeForUserClient scopes the revocation to one user and client', async () => {
  const tx = { execute: jest.fn(async () => [{ affectedRows: 3 }]) };
  await expect(require('../models/AuthSession').revokeForUserClient({ userId: 7, clientId: 'netzero-line-liff', now: NOW, tx }))
    .resolves.toBe(3);
  const [sql, values] = tx.execute.mock.calls[0];
  expect(sql.replace(/\s+/g, ' ')).toMatch(/^UPDATE auth_sessions SET revoked_at=\?,generation_exception_hash=NULL WHERE user_id=\? AND client_id=\? AND revoked_at IS NULL$/);
  expect(values).toEqual([NOW, 7, 'netzero-line-liff']);
});
test('session service never requires LineAccountService', () => {
  const source = require('node:fs').readFileSync(require.resolve('./SessionService'), 'utf8');
  expect(source).not.toMatch(/require\(\s*['"]\.\/LineAccountService['"]\s*\)/);
});
