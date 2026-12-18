const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const config = require('../config/env');
const { withTransaction: mainTransaction } = require('../config/database');
const User = require('../models/User');
const LineAccountLink = require('../models/LineAccountLink');
const { getSessionService } = require('./SessionService');
const { applicationError } = require('../errors/applicationError');
const { CLIENT_IDS } = require('../security/clientPolicy');

const DEFAULT_NAME = 'LINE user';
const MAX_NAME = 100;
const EMAIL_DOMAIN = 'line-users.invalid';
// Provider failures the caller should see as they are; any other refusal is INVALID_GRANT.
const PASS_THROUGH = new Set(['PROVIDER_UNAVAILABLE', 'AUTH_OVERLOADED']);
const REFUSED = new Set(['INVALID_GRANT', 'VALIDATION']);

// The same safe messages for every reason a link is unusable, so a reply reveals nothing.
const linkRequired = () =>
  applicationError('ACCOUNT_LINK_REQUIRED', 'This LINE account needs a NetZero account first');
const forbidden = () => applicationError('FORBIDDEN', 'This account cannot use LINE sign-in');
const conflict = () =>
  applicationError('CONFLICT', 'This LINE account already has a NetZero account');

// 'none' (no link), 'stale' (inactive account or changed credentials: treated as unlinked and
// replaced by the next link), 'admin' (current link, but admins may not use LINE) or 'live'.
function classify(link, user) {
  if (!link) return 'none';
  if (
    !user ||
    !user.isActive ||
    user.userId !== link.userId ||
    user.credentialGeneration !== link.credentialGeneration
  ) {
    return 'stale';
  }
  return user.role === 'admin' ? 'admin' : 'live';
}

function displayName(name) {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  return trimmed ? Array.from(trimmed).slice(0, MAX_NAME).join('') : DEFAULT_NAME;
}

// LINE sign-in, automatic buyer accounts and the link check used by refresh (design 6.4, 7.2).
// Account writes run on the main pool; the LINE call is never made inside a transaction.
// Lock order: the link row, then the user row.
function createLineAccountService({
  login,
  breaker,
  sessions,
  withTransaction = mainTransaction,
  users = User,
  links = LineAccountLink,
  clock = () => Math.floor(Date.now() / 1000),
  passwordHasher = bcrypt,
  bcryptRounds = config.auth.bcryptSaltRounds
} = {}) {
  const sessionService = () => sessions || getSessionService();

  async function verify(idToken) {
    const ticket = await breaker.permit();
    let identity;
    try {
      identity = await login.verifyIdToken(idToken);
    } catch (error) {
      await breaker.record(ticket, error?.code === 'PROVIDER_UNAVAILABLE');
      if (PASS_THROUGH.has(error?.code)) throw error;
      if (REFUSED.has(error?.code)) {
        throw applicationError('INVALID_GRANT', 'LINE sign-in could not be verified', {
          cause: error
        });
      }
      throw error;
    }
    await breaker.record(ticket, false);
    return identity;
  }

  async function startLineSession(userId, credentialGeneration, tx) {
    const service = sessionService();
    await service.revokeClientSessions({ userId, clientId: CLIENT_IDS.LINE_LIFF, tx });
    return service.issue({
      user: { userId },
      clientId: CLIENT_IDS.LINE_LIFF,
      expectedCredentialGeneration: credentialGeneration,
      tx
    });
  }

  async function resolveLinkedUser(lineUserId, { tx } = {}) {
    const read = async (connection) => {
      const link = await links.findByLineUserId(lineUserId, { tx: connection });
      const user = link && (await users.findById(link.userId, { tx: connection, authState: true }));
      if (classify(link, user) !== 'live') return null;
      return {
        userId: user.userId,
        role: user.role,
        credentialGeneration: user.credentialGeneration,
        isLineOnly: link.isLineOnly
      };
    };
    return tx ? read(tx) : withTransaction(read);
  }

  async function signInVerified(lineUserId) {
    return withTransaction(async (tx) => {
      const link = await links.findByLineUserId(lineUserId, { tx, lock: true });
      const user = link && (await users.lockAuthState({ userId: link.userId, tx }));
      const state = classify(link, user);
      if (state === 'admin') throw forbidden();
      if (state !== 'live') throw linkRequired();
      return startLineSession(user.userId, user.credentialGeneration, tx);
    });
  }

  async function signIn({ idToken }) {
    const { lineUserId } = await verify(idToken);
    return signInVerified(lineUserId);
  }

  async function createAutomaticAccount({ idToken }) {
    const identity = await verify(idToken);
    const { lineUserId } = identity;
    // The password is random and thrown away, so the account can never sign in with one.
    const passwordHash = await passwordHasher.hash(
      crypto.randomBytes(32).toString('hex'),
      bcryptRounds
    );
    const email = `line-${crypto.randomBytes(16).toString('hex')}@${EMAIL_DOMAIN}`;
    try {
      return await withTransaction(async (tx) => {
        // A plain read first: a locking read of a missing row would take a gap lock, and two
        // racing inserts would deadlock instead of one failing with a duplicate key.
        const seen = await links.findByLineUserId(lineUserId, { tx });
        const stale = seen && (await links.findByLineUserId(lineUserId, { tx, lock: true }));
        if (stale) {
          const owner = await users.lockAuthState({ userId: stale.userId, tx });
          if (classify(stale, owner) !== 'stale') throw conflict();
        }
        const userId = await users.insert(
          {
            email,
            passwordHash,
            firstName: displayName(identity.displayName),
            lastName: '',
            role: 'user'
          },
          { tx }
        );
        const created = await users.lockAuthState({ userId, tx });
        const link = {
          lineUserId,
          userId,
          isLineOnly: true,
          credentialGeneration: created.credentialGeneration,
          linkedAt: clock()
        };
        if (stale) {
          if (!(await links.repoint(link, { tx }))) throw conflict();
        } else {
          await links.insert(link, { tx });
        }
        return startLineSession(userId, created.credentialGeneration, tx);
      });
    } catch (error) {
      // Another request linked this LINE id first; this transaction rolled back, so no account
      // was left behind. Sign in to the winner's account instead.
      if (error?.code !== 'ER_DUP_ENTRY') throw error;
      return signInVerified(lineUserId);
    }
  }

  // Session renewal for netzero-line-liff: true only while the account's link is live.
  async function checkRefresh({ userId, tx } = {}) {
    try {
      const link = await links.findByUserId(userId, { tx });
      if (!link || link.userId !== userId) return false;
      const user = await users.findById(userId, { tx, authState: true });
      return classify(link, user) === 'live';
    } catch {
      return false;
    }
  }

  return Object.freeze({ resolveLinkedUser, signIn, createAutomaticAccount, checkRefresh });
}

module.exports = { createLineAccountService };
