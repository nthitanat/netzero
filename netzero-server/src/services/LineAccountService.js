const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const config = require('../config/env');
const { withTransaction: mainTransaction } = require('../config/database');
const User = require('../models/User');
const LineAccountLink = require('../models/LineAccountLink');
const LineLinkChange = require('../models/LineLinkChange');
const AuthSession = require('../models/AuthSession');
const ProductReservation = require('../models/ProductReservation');
const CommunityAccessService = require('./CommunityAccessService');
const { getSessionService } = require('./SessionService');
const { createLineLinkService, maskAccount } = require('./LineLinkService');
const { applicationError } = require('../errors/applicationError');
const { CLIENT_IDS } = require('../security/clientPolicy');
const { createKeyedQuota } = require('../config/keyedQuota');
const { blankToNull } = require('../utils/contactFields');
const { LINE_EMAIL_DOMAIN } = require('../utils/lineAccountEmail');

// Sign-ins, automatic accounts, connects and undos allowed per verified LINE id in the window
// (design 6.6, 6.9): one shared budget.
const SIGN_IN_LIMIT = 10;
const SIGN_IN_WINDOW_MS = 10 * 60 * 1000;
const DEFAULT_NAME = 'LINE user';
const MAX_NAME = 100;
// Provider failures the caller should see as they are; any other refusal is INVALID_GRANT.
const PASS_THROUGH = new Set(['PROVIDER_UNAVAILABLE', 'AUTH_OVERLOADED']);
const REFUSED = new Set(['INVALID_GRANT', 'VALIDATION']);

// The same safe messages for every reason a link is unusable, so a reply reveals nothing.
const linkRequired = () =>
  applicationError('ACCOUNT_LINK_REQUIRED', 'This LINE account needs a NetZero account first');
const forbidden = () => applicationError('FORBIDDEN', 'This account cannot use LINE sign-in');
const conflict = () =>
  applicationError('CONFLICT', 'This LINE account already has a NetZero account');
// Marks a lost race on a stale link: the winner's account is signed in to instead.
const RACE_LOST = 'LINE_LINK_RACE_LOST';
const raceLost = () =>
  Object.assign(new Error('Another request linked this LINE id first'), {
    code: RACE_LOST
  });
const NO_NOTICE = Object.freeze({ connected: async () => {} });

// 'none' (no link), 'stale' (missing account or changed credentials: treated as unlinked and
// replaced by the next link), 'blocked' (the linked account was deactivated: it stays linked, so
// the LINE user gets no session, no new account and no connect; user ruling 2026-12-18), 'admin'
// (current link, but admins may not use LINE) or 'live'.
function classify(link, user) {
  if (!link) return 'none';
  if (
    !user ||
    user.userId !== link.userId ||
    user.credentialGeneration !== link.credentialGeneration
  ) {
    return 'stale';
  }
  if (!user.isActive) return 'blocked';
  return user.role === 'admin' ? 'admin' : 'live';
}

function displayName(name) {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  return trimmed ? Array.from(trimmed).slice(0, MAX_NAME).join('') : DEFAULT_NAME;
}

// LINE sign-in, automatic buyer accounts and the link check used by refresh (design 6.4, 7.2);
// connect, undo, unlink and link status come from LineLinkService. Account writes run on the
// main pool; the LINE call is never made inside a transaction.
// Lock order: the link row, then the user rows (lower id first), then reservations.
function createLineAccountService({
  login,
  breaker,
  sessions,
  withTransaction = mainTransaction,
  users = User,
  links = LineAccountLink,
  reservations = ProductReservation,
  authSessions = AuthSession,
  changes = LineLinkChange,
  communityAccess = CommunityAccessService,
  notifier = NO_NOTICE,
  logger = console,
  clock = () => Math.floor(Date.now() / 1000),
  passwordHasher = bcrypt,
  bcryptRounds = config.auth.bcryptSaltRounds,
  signInQuota = createKeyedQuota({ limit: SIGN_IN_LIMIT, windowMs: SIGN_IN_WINDOW_MS })
} = {}) {
  const sessionService = () => sessions || getSessionService();

  // Logs only an error code: never ids, tokens or addresses.
  function logError(message, error) {
    try {
      logger.error(message, { code: typeof error?.code === 'string' ? error.code : 'UNKNOWN' });
    } catch {
      // A failing logger must not change the outcome.
    }
  }

  // A failure to record breaker health must not mask the verification outcome.
  async function record(ticket, failed) {
    try {
      await breaker.record(ticket, failed);
    } catch (error) {
      logError('LINE login breaker record failed', error);
    }
  }

  async function verify(idToken) {
    const ticket = await breaker.permit();
    let identity;
    try {
      identity = await login.verifyIdToken(idToken);
    } catch (error) {
      await record(ticket, error?.code === 'PROVIDER_UNAVAILABLE');
      if (PASS_THROUGH.has(error?.code)) throw error;
      if (REFUSED.has(error?.code)) {
        throw applicationError('INVALID_GRANT', 'LINE sign-in could not be verified', {
          cause: error
        });
      }
      throw error;
    }
    await record(ticket, false);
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

  // Every sign-in also refreshes the stored LINE name; a blank one never erases it.
  async function signInVerified({ lineUserId, displayName: lineName }) {
    return withTransaction(async (tx) => {
      const link = await links.findByLineUserId(lineUserId, { tx, lock: true });
      const user = link && (await users.lockAuthState({ userId: link.userId, tx }));
      const state = classify(link, user);
      if (state === 'admin' || state === 'blocked') throw forbidden();
      if (state !== 'live') throw linkRequired();
      const currentName = blankToNull(lineName);
      if (currentName && currentName !== link.displayName) {
        await links.updateDisplayName({ lineUserId, displayName: currentName }, { tx });
      }
      return startLineSession(user.userId, user.credentialGeneration, tx);
    });
  }

  // Counted after verification, so only a proven LINE id spends (or is limited by) its quota.
  function takeSignIn(lineUserId) {
    if (!signInQuota.take(lineUserId)) {
      throw applicationError('AUTH_OVERLOADED', 'Too many sign-in attempts. Try again later');
    }
  }

  async function signIn({ idToken }) {
    const identity = await verify(idToken);
    takeSignIn(identity.lineUserId);
    return signInVerified(identity);
  }

  // A cheap read before the password hash, so a refused call does not cost a bcrypt hash.
  // lockAuthState also returns a deactivated account (findById does not), so 'blocked' is seen.
  async function linkState(lineUserId) {
    return withTransaction(async (tx) => {
      const link = await links.findByLineUserId(lineUserId, { tx });
      const user = link && (await users.lockAuthState({ userId: link.userId, tx }));
      return classify(link, user);
    });
  }

  // `contact` holds the optional details from the account notice; any of them may be missing.
  async function createAutomaticAccount({ idToken, contact = {} }) {
    const identity = await verify(idToken);
    const { lineUserId } = identity;
    takeSignIn(lineUserId);
    const current = await linkState(lineUserId);
    if (current === 'blocked') throw forbidden();
    if (current === 'live' || current === 'admin') throw conflict();
    // The password is random and thrown away, so the account can never sign in with one.
    const passwordHash = await passwordHasher.hash(
      crypto.randomBytes(32).toString('hex'),
      bcryptRounds
    );
    const email = `line-${crypto.randomBytes(16).toString('hex')}@${LINE_EMAIL_DOMAIN}`;
    try {
      return await withTransaction(async (tx) => {
        // A plain read first: a locking read of a missing row would take a gap lock, and two
        // racing inserts would deadlock instead of one failing with a duplicate key.
        const seen = await links.findByLineUserId(lineUserId, { tx });
        const stale = seen && (await links.findByLineUserId(lineUserId, { tx, lock: true }));
        if (stale) {
          const owner = await users.lockAuthState({ userId: stale.userId, tx });
          const state = classify(stale, owner);
          if (state === 'blocked' && stale.userId === seen.userId) throw forbidden();
          if (state !== 'stale') {
            throw stale.userId === seen.userId ? conflict() : raceLost();
          }
        }
        const userId = await users.insert(
          {
            email,
            passwordHash,
            firstName: displayName(identity.displayName),
            lastName: '',
            role: 'user',
            phoneNumber: blankToNull(contact.phoneNumber),
            address: blankToNull(contact.address)
          },
          { tx }
        );
        const created = await users.lockAuthState({ userId, tx });
        const link = {
          lineUserId,
          userId,
          isLineOnly: true,
          credentialGeneration: created.credentialGeneration,
          linkedAt: clock(),
          displayName: blankToNull(identity.displayName),
          contactLineId: blankToNull(contact.contactLineId)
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
      if (error?.code !== 'ER_DUP_ENTRY' && error?.code !== RACE_LOST) throw error;
      return signInVerified(identity);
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

  const linking = createLineLinkService({
    verify,
    takeQuota: takeSignIn,
    classify,
    sessionService,
    logError,
    withTransaction,
    users,
    links,
    reservations,
    authSessions,
    changes,
    communityAccess,
    notifier,
    clock,
    passwordHasher
  });

  return Object.freeze({
    // The one breaker-wrapped LINE ID token check, shared with the order ticket service.
    verifyIdToken: verify,
    resolveLinkedUser,
    signIn,
    createAutomaticAccount,
    checkRefresh,
    ...linking
  });
}

// `classifyLink` is the one link eligibility rule, shared with the order ticket service.
module.exports = { createLineAccountService, maskAccount, classifyLink: classify };
