const crypto = require('node:crypto');
const { applicationError } = require('../errors/applicationError');
const { CLIENT_IDS } = require('../security/clientPolicy');
const { blankToNull } = require('../utils/contactFields');

const UNDO_SECONDS = 7 * 24 * 60 * 60;
const ID_TOKEN_MAX_AGE = 300;
const SESSION_MAX_AGE = 600;
const UNDO_ID = /^[A-Za-z0-9_-]{43}$/;

const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
const notLinked = Object.freeze({
  isLinked: false,
  linkedAt: null,
  maskedAccount: null,
  contactLineId: null,
  undoOffer: null
});

const unconfirmed = () => applicationError('VALIDATION', 'Confirm the connection to continue');
const reauthenticate = () =>
  applicationError('REAUTHENTICATION_REQUIRED', 'Please sign in again to connect LINE');
const staleToken = () => applicationError('INVALID_GRANT', 'LINE sign-in could not be verified');
const adminRefused = () => applicationError('FORBIDDEN', 'This account cannot connect LINE');
const accountLinked = () =>
  applicationError('CONFLICT', 'This account is already connected to a LINE account');
const lineLinked = () =>
  applicationError('CONFLICT', 'This LINE account is already connected to another account');
const ownProduct = () =>
  applicationError('CONFLICT', 'These orders cannot move to an account that sells the products');
const blockedUndo = () => applicationError('FORBIDDEN', 'This LINE account cannot be changed');
const unknownUndo = () => applicationError('INVALID_GRANT', 'This undo link is not valid');
const undoExpired = () => applicationError('ATTEMPT_EXPIRED', 'This undo link has expired');
const undoDone = () => applicationError('CONFLICT', 'This connection has already been changed');
const unlinkRefused = () => applicationError('FORBIDDEN', 'LINE cannot be disconnected here');
const wrongPassword = () => applicationError('INVALID_PROOF', 'The password is not correct');

// 'Somchai (s***@example.com)': the first name and the email masked to its first character and
// domain, never the full address (design 6.13).
function maskAccount({ firstName, email } = {}) {
  const name = typeof firstName === 'string' ? firstName.trim() : '';
  const at = typeof email === 'string' ? email.lastIndexOf('@') : -1;
  const masked =
    at > 0 && at < email.length - 1 ? `${Array.from(email)[0]}***${email.slice(at)}` : '***';
  return name ? `${name} (${masked})` : masked;
}

// Phone number and address follow the person when their automatic account is connected. The copy
// fills only what the connected account has left blank and is recorded with the connect. Undo and
// unlink take back a recorded copy that nobody has changed since, so a mistaken connect leaves no
// one's details in another account and an account's own details are never cleared.
const CONTACT_FIELDS = ['phoneNumber', 'address'];
function contactToCopy(from, target) {
  const fields = CONTACT_FIELDS.filter(
    (field) => blankToNull(from[field]) && !blankToNull(target[field])
  );
  return Object.fromEntries(fields.map((field) => [field, from[field]]));
}
function contactToClear({ copiedContactFields }, from, target) {
  const fields = CONTACT_FIELDS.filter(
    (field) => copiedContactFields.includes(field) && from[field] === target[field]
  );
  return Object.fromEntries(fields.map((field) => [field, null]));
}

// Connect an existing account, its notice and undo, password unlink and link status (design 6.4,
// 6.13, 7.2). Built by createLineAccountService, which supplies the shared token check (`verify`),
// the per LINE id quota (`takeQuota`, spent after verification) and link classification
// (`classify`). LINE is never called inside a transaction.
// Lock order: link rows, then users (lower id first), then the website session (connect), then
// reservations.
function createLineLinkService({
  verify,
  takeQuota,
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
}) {
  const revokeLine = (userId, tx) =>
    sessionService().revokeClientSessions({ userId, clientId: CLIENT_IDS.LINE_LIFF, tx });

  // A plain read first: a locking read of a missing row takes a gap lock, and racing inserts
  // would deadlock instead of one failing with a duplicate key.
  async function lockLinkOfLine(lineUserId, tx) {
    const seen = await links.findByLineUserId(lineUserId, { tx });
    return seen && links.findByLineUserId(lineUserId, { tx, lock: true });
  }
  async function lockLinkOfUser(userId, tx) {
    const seen = await links.findByUserId(userId, { tx });
    return seen && links.findByUserId(userId, { tx, lock: true });
  }
  async function lockUsers(userIds, tx) {
    const locked = new Map();
    const ordered = [...new Set(userIds.filter((id) => id !== null && id !== undefined))].sort(
      (a, b) => a - b
    );
    for (const userId of ordered) locked.set(userId, await users.lockAuthState({ userId, tx }));
    return locked;
  }

  // The notice is sent after the commit and never fails the connect; only an error code is logged.
  function notify(notice) {
    Promise.resolve()
      .then(() => notifier.connected(notice))
      .catch((error) => logError('LINE connect notice failed', error));
  }

  async function saveContactChanges(userId, changed, tx) {
    if (Object.keys(changed).length > 0) await users.updateById(userId, changed, { tx });
  }

  async function moveAutomaticReservations({ from, target, tx }) {
    const held = await reservations.listIdsForCustomer(from.userId, { tx });
    if (held.length === 0) return { ids: [], count: 0 };
    const headCommunityIds = await communityAccess.listHeadCommunityIds({ actor: target }, { tx });
    const managed = held.some(({ product }) =>
      communityAccess.isProductManager({ actor: target, product, headCommunityIds })
    );
    if (managed) throw ownProduct();
    const ids = held.map(({ reservationId }) => reservationId);
    const count = await reservations.moveCustomer(
      { reservationIds: ids, fromUserId: from.userId, toUserId: target.userId },
      { tx }
    );
    return { ids, count };
  }

  // The website session must be live and at most 10 minutes old. `lock` re-reads the latest
  // committed row under the account lock (users before sessions, as SessionService locks them).
  async function requireFreshSession(actor, tx, lock = false) {
    const createdAt = await authSessions.findCreatedAt({
      sessionId: actor.sid,
      userId: actor.userId,
      clientId: CLIENT_IDS.PUBLIC,
      tx,
      ...(lock && { lock: true })
    });
    if (!Number.isFinite(createdAt) || clock() - createdAt > SESSION_MAX_AGE) {
      throw reauthenticate();
    }
  }

  async function connectLocked({ lineUserId, displayName, actor, undoId, tx }) {
    const now = clock();
    const userId = actor.userId;
    const link = await lockLinkOfLine(lineUserId, tx);
    const own = await lockLinkOfUser(userId, tx);
    const locked = await lockUsers([userId, link?.userId], tx);
    const target = locked.get(userId);
    if (!target || !target.isActive) throw reauthenticate();
    // A password change or logout while LINE verified the token ends the connect here.
    if (target.credentialGeneration !== actor.credential_generation) throw reauthenticate();
    await requireFreshSession(actor, tx, true);
    if (target.role === 'admin') throw adminRefused();
    // An account holds one live link; an out-of-date one is replaced below.
    if (own && classify(own, target) === 'live') throw accountLinked();
    let from = null;
    if (link && link.userId !== userId) {
      const state = classify(link, locked.get(link.userId));
      if (state === 'live' && link.isLineOnly) from = locked.get(link.userId);
      else if (state !== 'stale') throw lineLinked();
    }
    let moved = { ids: [], count: 0 };
    let copied = {};
    if (from) {
      moved = await moveAutomaticReservations({ from, target, tx });
      copied = contactToCopy(from, target);
      await saveContactChanges(userId, copied, tx);
      await users.deactivate(from.userId, { tx });
      await revokeLine(from.userId, tx);
    }
    if (own && own.lineUserId !== lineUserId) {
      await links.remove({ lineUserId: own.lineUserId }, { tx });
    }
    const next = {
      lineUserId,
      userId,
      isLineOnly: false,
      credentialGeneration: target.credentialGeneration,
      linkedAt: now,
      displayName: blankToNull(displayName)
    };
    if (link) {
      if (!(await links.repoint(next, { tx }))) throw lineLinked();
    } else {
      await links.insert(next, { tx });
    }
    await revokeLine(userId, tx);
    // Records are ordered by created_at (seconds), so each one is strictly newer than the LINE
    // id's previous one: undo accepts only the newest. Connects for one LINE id are serialised
    // by its link row lock, or by the duplicate key when there is no link.
    const previous = await changes.findNewestByLineUserId(lineUserId, { tx });
    const createdAt = previous && previous.createdAt >= now ? previous.createdAt + 1 : now;
    await changes.insert(
      {
        id: digest(undoId),
        lineUserId,
        fromUserId: from ? from.userId : null,
        toUserId: userId,
        movedReservationIds: moved.ids,
        createdAt,
        expiresAt: createdAt + UNDO_SECONDS,
        copiedContactFields: Object.keys(copied)
      },
      { tx }
    );
    return {
      linkedAt: now,
      movedReservationCount: moved.count,
      maskedAccount: maskAccount(target)
    };
  }

  async function connect({ actor, idToken, confirm } = {}) {
    if (confirm !== true) throw unconfirmed();
    if (actor?.client_id !== CLIENT_IDS.PUBLIC || typeof actor.sid !== 'string') {
      throw reauthenticate();
    }
    if (actor.role === 'admin') throw adminRefused();
    // A cheap refusal before calling LINE; checked again under the account lock.
    await withTransaction((tx) => requireFreshSession(actor, tx));
    const { lineUserId, displayName, issuedAt } = await verify(idToken);
    takeQuota(lineUserId);
    if (!Number.isSafeInteger(issuedAt) || clock() - issuedAt > ID_TOKEN_MAX_AGE) {
      throw staleToken();
    }
    const undoId = crypto.randomBytes(32).toString('base64url');
    let outcome;
    try {
      outcome = await withTransaction((tx) =>
        connectLocked({ lineUserId, displayName, actor, undoId, tx })
      );
    } catch (error) {
      // Another request linked this LINE id or this account first; this one rolled back.
      if (error?.code === 'ER_DUP_ENTRY') throw lineLinked();
      throw error;
    }
    notify({ lineUserId, undoId, maskedAccount: outcome.maskedAccount });
    return { linkedAt: outcome.linkedAt, movedReservationCount: outcome.movedReservationCount };
  }

  async function undoLocked({ lineUserId, undoId, tx }) {
    const now = clock();
    const link = await lockLinkOfLine(lineUserId, tx);
    const change =
      undoId === undefined
        ? await changes.findNewestByLineUserId(lineUserId, { tx, lock: true })
        : await changes.findById(digest(undoId), { tx, lock: true });
    if (!change || change.lineUserId !== lineUserId) throw unknownUndo();
    if (change.undoneAt !== null) throw undoDone();
    if (change.expiresAt <= now) throw undoExpired();
    // The link has moved on since this connect (unlinked, relinked or replaced).
    if (!link || link.userId !== change.toUserId) throw undoDone();
    // Only the newest connect can be undone: an older record no longer describes the link. A
    // locking read sees connects committed while this transaction waited for the link row.
    const newest =
      undoId === undefined
        ? change
        : await changes.findNewestByLineUserId(lineUserId, { tx, lock: true });
    if (!newest || newest.id !== change.id) throw undoDone();
    const locked = await lockUsers([change.toUserId, change.fromUserId], tx);
    // A deactivated connected account blocks its LINE user; undo must not restore a way back in.
    if (!locked.get(change.toUserId)?.isActive) throw blockedUndo();
    if (change.fromUserId === null) {
      await links.remove({ lineUserId }, { tx });
    } else {
      const from = locked.get(change.fromUserId);
      if (!from) throw undoDone();
      await users.reactivate(from.userId, { tx });
      const target = locked.get(change.toUserId);
      await saveContactChanges(target.userId, contactToClear(change, from, target), tx);
      const restored = await links.repoint(
        {
          lineUserId,
          userId: from.userId,
          isLineOnly: true,
          credentialGeneration: from.credentialGeneration,
          linkedAt: now
        },
        { tx }
      );
      if (!restored) throw undoDone();
      await reservations.moveCustomer(
        {
          reservationIds: change.movedReservationIds,
          fromUserId: change.toUserId,
          toUserId: from.userId
        },
        { tx }
      );
      await revokeLine(from.userId, tx);
    }
    await revokeLine(change.toUserId, tx);
    if (!(await changes.markUndone({ id: change.id, undoneAt: now }, { tx }))) throw undoDone();
    return { restored: true };
  }

  // Undo from the push notice ({ undoId, idToken }) or from the LIFF banner ({ idToken } alone:
  // the newest connect of the verified LINE id). Either way the LINE id must match the record.
  async function undo({ undoId, idToken } = {}) {
    const id = undoId === null ? undefined : undoId;
    if (id !== undefined && (typeof id !== 'string' || !UNDO_ID.test(id))) throw unknownUndo();
    const { lineUserId } = await verify(idToken);
    takeQuota(lineUserId);
    try {
      return await withTransaction((tx) => undoLocked({ lineUserId, undoId: id, tx }));
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') throw undoDone();
      throw error;
    }
  }

  // Website only, with the account password; never for automatic (LINE-only) accounts.
  async function unlink({ actor, password } = {}) {
    if (!actor || actor.client_id === CLIENT_IDS.LINE_LIFF) throw unlinkRefused();
    const userId = actor.userId;
    const observed = await withTransaction(async (tx) => {
      const link = await links.findByUserId(userId, { tx });
      const user = await users.findById(userId, { tx, includePassword: true, authState: true });
      return { link, user };
    });
    if (observed.link?.isLineOnly) throw unlinkRefused();
    const matches =
      observed.user &&
      typeof password === 'string' &&
      (await passwordHasher.compare(password, observed.user.passwordHash));
    if (!matches) throw wrongPassword();
    if (!observed.link) return { unlinked: false };
    return withTransaction(async (tx) => {
      const link = await links.findByLineUserId(observed.link.lineUserId, { tx, lock: true });
      // The connect that made this link, while its record is kept (LineCleanupService).
      const newest = link && (await changes.findNewestByLineUserId(link.lineUserId, { tx }));
      const change = newest?.toUserId === userId && newest.undoneAt === null ? newest : null;
      const locked = await lockUsers([userId, change?.fromUserId], tx);
      const user = locked.get(userId);
      if (!user?.isActive || user.credentialGeneration !== observed.user.credentialGeneration) {
        throw wrongPassword();
      }
      if (!link || link.userId !== userId) return { unlinked: false };
      if (link.isLineOnly) throw unlinkRefused();
      const from = change && locked.get(change.fromUserId);
      if (from) await saveContactChanges(userId, contactToClear(change, from, user), tx);
      await links.remove({ lineUserId: link.lineUserId }, { tx });
      await revokeLine(userId, tx);
      return { unlinked: true };
    });
  }

  // Link status. The undo offer (its expiry only, never the undo id) goes only to a LIFF session
  // whose linked LINE id has an open connect record for this account.
  async function readStatus({ actor } = {}) {
    const userId = actor?.userId;
    return withTransaction(async (tx) => {
      const link = await links.findByUserId(userId, { tx });
      const user = link && (await users.findById(userId, { tx, authState: true }));
      if (classify(link, user) !== 'live') return { ...notLinked };
      let undoOffer = null;
      if (actor.client_id === CLIENT_IDS.LINE_LIFF) {
        const change = await changes.findNewestByLineUserId(link.lineUserId, { tx });
        if (
          change &&
          change.toUserId === userId &&
          change.undoneAt === null &&
          change.expiresAt > clock()
        ) {
          undoOffer = { expiresAt: change.expiresAt };
        }
      }
      return {
        isLinked: true,
        linkedAt: link.linkedAt,
        maskedAccount: link.isLineOnly ? null : maskAccount(user),
        contactLineId: link.contactLineId ?? null,
        undoOffer
      };
    });
  }

  return { connect, undo, unlink, readStatus };
}

module.exports = { createLineLinkService, maskAccount };
