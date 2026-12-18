const crypto = require('node:crypto');
const security = require('../security/jwtProfile');
const sessionModel = require('../models/AuthSession');
const refreshModel = require('../models/RefreshToken');
const { CLIENT_IDS, getClientPolicy } = require('../security/clientPolicy');
const IDLE_SECONDS = 7 * 86400;
const ABSOLUTE_SECONDS = 30 * 86400;
const digest = (token) => crypto.createHash('sha256').update(token).digest('hex');

function failure(code) {
  const error = new Error('Authentication must be established again');
  error.code = code;
  return error;
}
function publicUser(user) {
  const { passwordHash, credentialGeneration, ...visible } = user;
  return visible;
}

function createSessionService({
  profiles,
  withTransaction,
  users,
  sessions = sessionModel,
  refreshTokens = refreshModel,
  clients,
  refreshEligibility,
  clock = () => Math.floor(Date.now() / 1000)
} = {}) {
  const requireReady = () => {
    if (
      !profiles?.refresh?.signer ||
      !profiles?.access?.signer ||
      typeof withTransaction !== 'function'
    )
      throw failure('AUTH_NOT_READY');
  };
  const userModel = () => users || require('../models/User');
  async function authenticateClient(clientId, clientProof, tx) {
    if (getClientPolicy(clientId)?.isPublic && !clientProof) return;
    if (
      clientProof &&
      clientProof.clientId === clientId &&
      clients &&
      (await clients.authenticate({ clientId, secret: clientProof.secret }, tx))
    )
      return;
    throw failure('INVALID_CLIENT');
  }
  function makePair(user, session, now) {
    const refreshTokenExpiresAt = Math.min(now + IDLE_SECONDS, session.absoluteExpiresAt);
    const accessTokenExpiresAt = Math.min(now + 900, session.absoluteExpiresAt);
    const input = { actor: user, session, nowSeconds: now };
    const accessToken = security.issueAccessToken({
      ...input,
      profile: profiles.access,
      expiresAtSeconds: accessTokenExpiresAt
    });
    const refreshToken = security.issueRefreshToken({
      ...input,
      profile: profiles.refresh,
      expiresAtSeconds: refreshTokenExpiresAt
    });
    const claims = security.verifyRefreshToken({
      token: refreshToken,
      profile: profiles.refresh,
      nowSeconds: now
    });
    return {
      pair: {
        token: accessToken,
        accessToken,
        refreshToken,
        accessTokenExpiresAt,
        refreshTokenExpiresAt,
        sessionId: session.id,
        tokenType: 'Bearer',
        user: publicUser(user)
      },
      record: {
        hash: digest(refreshToken),
        jti: claims.jti,
        sessionId: session.id,
        credentialGeneration: user.credentialGeneration,
        issuedAt: now,
        expiresAt: refreshTokenExpiresAt
      }
    };
  }
  // A client whose policy names a refresh check renews only when the injected check says true.
  async function refreshAllowed(clientId, userId, tx) {
    if (!getClientPolicy(clientId)?.refreshCheck) return true;
    return (await refreshEligibility?.({ clientId, userId, tx })) === true;
  }
  function readProof(refreshToken) {
    requireReady();
    try {
      return security.verifyRefreshToken({
        token: refreshToken,
        profile: profiles.refresh,
        nowSeconds: clock()
      });
    } catch {
      throw failure('INVALID_GRANT');
    }
  }
  function bound(session, token, claims, hash, now) {
    return (
      session &&
      token &&
      session.id === claims.sid &&
      session.userId === claims.userId &&
      session.clientId === claims.client_id &&
      token.sessionId === session.id &&
      token.hash === hash &&
      token.jti === claims.jti &&
      token.credentialGeneration === claims.credential_generation &&
      token.expiresAt === claims.exp &&
      token.expiresAt > now
    );
  }

  async function issue({
    user,
    clientId = CLIENT_IDS.PUBLIC,
    expectedCredentialGeneration,
    clientProof,
    tx
  }) {
    requireReady();
    await authenticateClient(clientId, clientProof, tx);
    const operation = async (transaction) => {
      const current = await userModel().lockAuthState({ userId: user.userId, tx: transaction });
      if (!current || !current.isActive) throw failure('ACCOUNT_INACTIVE');
      if (
        !Number.isSafeInteger(expectedCredentialGeneration) ||
        current.credentialGeneration !== expectedCredentialGeneration
      ) {
        throw failure('REAUTHENTICATION_REQUIRED');
      }
      const now = clock();
      const session = {
        id: crypto.randomBytes(32).toString('base64url'),
        userId: current.userId,
        clientId,
        credentialGeneration: current.credentialGeneration,
        createdAt: now,
        idleExpiresAt: now + IDLE_SECONDS,
        absoluteExpiresAt: now + ABSOLUTE_SECONDS
      };
      const minted = makePair(current, session, now);
      await sessions.insert({ session, tx: transaction });
      await refreshTokens.insert({ token: minted.record, tx: transaction });
      return minted.pair;
    };
    return tx ? operation(tx) : withTransaction(operation);
  }

  async function rotate({ refreshToken, clientProof }) {
    const claims = readProof(refreshToken);
    await authenticateClient(claims.client_id, clientProof);
    const hash = digest(refreshToken);
    const result = await withTransaction(async (tx) => {
      const current = await userModel().lockAuthState({ userId: claims.userId, tx });
      const session = await sessions.findForUpdate({ sessionId: claims.sid, tx });
      const token = await refreshTokens.findForUpdate({ tokenHash: hash, tx });
      const now = clock();
      if (!bound(session, token, claims, hash, now)) throw failure('INVALID_GRANT');
      if (session.revokedAt !== null) throw failure('REAUTHENTICATION_REQUIRED');
      if (token.consumedAt !== null) {
        await sessions.revoke({ sessionId: session.id, now, tx });
        // Return through commit. Throwing here would roll back the reuse revocation.
        return { failure: 'REFRESH_REUSED' };
      }
      if (
        !current ||
        !current.isActive ||
        session.idleExpiresAt <= now ||
        session.absoluteExpiresAt <= now ||
        session.credentialGeneration !== current.credentialGeneration ||
        (token.credentialGeneration !== current.credentialGeneration &&
          session.generationExceptionHash !== hash)
      ) {
        throw failure('REAUTHENTICATION_REQUIRED');
      }
      if (!(await refreshAllowed(session.clientId, claims.userId, tx))) {
        throw failure('REAUTHENTICATION_REQUIRED');
      }
      const minted = makePair(current, session, now);
      await refreshTokens.insert({ token: minted.record, tx });
      if (
        !(await refreshTokens.consume({
          tokenHash: hash,
          successorHash: minted.record.hash,
          now,
          tx
        })) ||
        !(await sessions.advanceIdle({
          sessionId: session.id,
          idleExpiresAt: minted.pair.refreshTokenExpiresAt,
          tx
        }))
      ) {
        throw failure('REAUTHENTICATION_REQUIRED');
      }
      return minted.pair;
    });
    if (result.failure) throw failure(result.failure);
    return result;
  }

  async function revoke({ refreshToken, clientProof, actor }) {
    const claims = readProof(refreshToken);
    await authenticateClient(claims.client_id, clientProof);
    if (actor && (actor.userId ?? actor.id) !== claims.userId) throw failure('INVALID_GRANT');
    return withTransaction(async (tx) => {
      await userModel().lockAuthState({ userId: claims.userId, tx });
      const session = await sessions.findForUpdate({ sessionId: claims.sid, tx });
      const token = await refreshTokens.findForUpdate({ tokenHash: digest(refreshToken), tx });
      if (!bound(session, token, claims, digest(refreshToken), clock()))
        throw failure('INVALID_GRANT');
      if (session.revokedAt === null)
        await sessions.revoke({ sessionId: session.id, now: clock(), tx });
      return { revocation: 'confirmed' };
    });
  }
  async function revokeClientSessions({ userId, clientId, tx }) {
    const operation = (transaction) =>
      sessions.revokeForUserClient({ userId, clientId, now: clock(), tx: transaction });
    return tx ? operation(tx) : withTransaction(operation);
  }
  return { issue, rotate, revoke, revokeClientSessions };
}

let singleton;
function getSessionService() {
  if (!singleton)
    singleton = createSessionService({
      profiles: require('../config/authProfiles').getAuthProfiles(),
      withTransaction: require('../config/database').withTransaction,
      clients: require('../config/federation').getFederationRuntime()?.clients,
      refreshEligibility: (input) => require('../config/lineRuntime').checkLineRefresh(input)
    });
  return singleton;
}
module.exports = { createSessionService, getSessionService };
