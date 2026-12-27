const bcrypt = require('bcryptjs');
const User = require('../models/User');
const LineAccountLink = require('../models/LineAccountLink');
const config = require('../config/env');
const { applicationError } = require('../errors/applicationError');

const DEFAULT_PAGE_SIZE = config.pagination.userPageSize;
const MAX_PAGE_SIZE = config.pagination.maxPageSize;

function actorId(actor) {
  return actor.userId ?? actor.id;
}

function assertCanAccess(actor, userId) {
  if (actor.role !== 'admin' && actorId(actor) !== userId) {
    throw applicationError('FORBIDDEN', 'Access denied. You can only access your own profile');
  }
}

async function requireUser(userId) {
  const user = await User.findById(userId);
  if (!user) throw applicationError('NOT_FOUND', 'User not found');
  return user;
}

async function getUserById({ actor, userId }) {
  assertCanAccess(actor, userId);
  return requireUser(userId);
}

async function getCurrentUser({ actor }) {
  return requireUser(actorId(actor));
}

async function listUsers({ actor, page = 1, limit = DEFAULT_PAGE_SIZE }) {
  if (actor.role !== 'admin')
    throw applicationError('FORBIDDEN', 'Access denied. Admin privileges required');
  const pageSize = Math.min(limit, MAX_PAGE_SIZE);
  const offset = (page - 1) * pageSize;
  const [users, totalCount] = await Promise.all([
    User.findAll({ limit: pageSize, offset }),
    User.countActive()
  ]);
  return {
    users,
    pagination: {
      currentPage: page,
      totalPages: Math.ceil(totalCount / pageSize),
      totalCount,
      limit: pageSize
    }
  };
}

async function updateUser({ actor, userId, updates }) {
  assertCanAccess(actor, userId);
  await requireUser(userId);
  const didUpdate = await User.updateById(userId, updates);
  if (!didUpdate) throw applicationError('VALIDATION', 'Failed to update user');
  return requireUser(userId);
}

// Saves a phone number and address on the caller's own record; nothing else can change here.
function createContactUpdater({ users = User } = {}) {
  return async function updateContact({ actor, phoneNumber, address }, { tx } = {}) {
    const userId = actorId(actor);
    if (!(await users.updateById(userId, { phoneNumber, address }, { tx }))) {
      throw applicationError('NOT_FOUND', 'User not found');
    }
    const user = await users.findById(userId, { tx });
    if (!user) throw applicationError('NOT_FOUND', 'User not found');
    return user;
  };
}
const updateContact = createContactUpdater();

function createPasswordUpdater({
  users = User,
  links = LineAccountLink,
  withTransaction = require('../config/database').withTransaction,
  userSessions = require('../models/AuthSession'),
  passwordHasher = bcrypt,
  bcryptSaltRounds = config.auth.bcryptSaltRounds,
  isEnabled = () => config.auth.localRefreshEnabled,
  clock = () => Math.floor(Date.now() / 1000)
} = {}) {
  return async function updatePassword({ actor, userId, currentPassword, newPassword }) {
    assertCanAccess(actor, userId);
    if (!isEnabled()) throw applicationError('AUTH_NOT_READY', 'Local authentication is not ready');
    const observed = await users.findById(userId, { includePassword: true, authState: true });
    if (!observed) throw applicationError('NOT_FOUND', 'User not found');
    if (actor.role !== 'admin') {
      if (!currentPassword) throw applicationError('VALIDATION', 'Current password is required');
      if (!(await passwordHasher.compare(currentPassword, observed.passwordHash))) {
        throw applicationError('UNAUTHORIZED', 'Current password is incorrect');
      }
    }
    if (await withTransaction((tx) => links.isLineOnlyUser(userId, { tx }))) {
      throw applicationError('FORBIDDEN', 'Password sign-in is not available for this account');
    }
    const passwordHash = await passwordHasher.hash(newPassword, bcryptSaltRounds);
    await withTransaction(async (tx) => {
      const current = await users.lockAuthState({ userId, tx });
      if (
        !current ||
        !current.isActive ||
        current.credentialGeneration !== observed.credentialGeneration ||
        current.passwordHash !== observed.passwordHash
      ) {
        throw applicationError(
          'REAUTHENTICATION_REQUIRED',
          'Account credentials changed; sign in again'
        );
      }
      if (
        !(await users.updatePasswordHash(userId, passwordHash, {
          tx,
          expectedGeneration: current.credentialGeneration
        }))
      ) {
        throw applicationError(
          'REAUTHENTICATION_REQUIRED',
          'Account credentials changed; sign in again'
        );
      }
      await userSessions.revokeForUser({ userId, now: clock(), tx });
    });
  };
}
const updatePassword = createPasswordUpdater();

async function deleteUser({ actor, userId }) {
  assertCanAccess(actor, userId);
  await requireUser(userId);
  if (actor.role === 'admin' && actorId(actor) === userId) {
    throw applicationError('VALIDATION', 'Admin cannot delete their own account');
  }
  const didDelete = await User.deactivate(userId);
  if (!didDelete) throw applicationError('VALIDATION', 'Failed to delete user');
}

module.exports = {
  createContactUpdater,
  createPasswordUpdater,
  updateContact,
  getUserById,
  getCurrentUser,
  listUsers,
  updateUser,
  updatePassword,
  deleteUser
};
