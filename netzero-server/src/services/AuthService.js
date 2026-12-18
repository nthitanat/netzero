const bcrypt = require('bcryptjs');
const User = require('../models/User');
const config = require('../config/env');
const { withTransaction: defaultTransaction } = require('../config/database');
const { getSessionService } = require('./SessionService');
const { applicationError } = require('../errors/applicationError');
const { CLIENT_IDS } = require('../security/clientPolicy');

const DEFAULT_ROLE = 'user';

function createAuthService({
  users = User,
  sessions,
  withTransaction = defaultTransaction,
  passwordHasher = bcrypt,
  bcryptSaltRounds = config.auth.bcryptSaltRounds,
  isEnabled = () => config.auth.localRefreshEnabled
} = {}) {
  function requireEnabled() {
    if (!isEnabled()) throw applicationError('AUTH_NOT_READY', 'Local authentication is not ready');
  }
  const sessionService = () => sessions || getSessionService();
  async function register({ data }) {
    requireEnabled();
    if (await users.emailExists(data.email, null, { includeInactive: true })) {
      throw applicationError('CONFLICT', 'User with this email already exists');
    }
    const passwordHash = await passwordHasher.hash(data.password, bcryptSaltRounds);
    return withTransaction(async (tx) => {
      let userId;
      try {
        userId = await users.insert({ ...data, passwordHash, role: DEFAULT_ROLE }, { tx });
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY')
          throw applicationError('CONFLICT', 'User with this email already exists', {
            cause: error
          });
        throw error;
      }
      return sessionService().issue({
        user: { userId },
        expectedCredentialGeneration: 0,
        clientId: CLIENT_IDS.PUBLIC,
        tx
      });
    });
  }
  async function login({ email, password }) {
    requireEnabled();
    const user = await users.findByEmail(email, { authState: true });
    if (!user || !(await passwordHasher.compare(password, user.passwordHash))) {
      throw applicationError('UNAUTHORIZED', 'Invalid email or password');
    }
    return withTransaction(async (tx) => {
      const pair = await sessionService().issue({
        user,
        clientId: CLIENT_IDS.PUBLIC,
        expectedCredentialGeneration: user.credentialGeneration,
        tx
      });
      await users.updateLastLogin(user.userId, { tx });
      return pair;
    });
  }
  async function verifyToken({ actor }) {
    const user = await users.findById(actor.userId ?? actor.id);
    if (!user) throw applicationError('UNAUTHORIZED', 'User not found');
    return user;
  }
  async function refreshToken({ refreshToken, clientProof }) {
    requireEnabled();
    return sessionService().rotate({ refreshToken, clientProof });
  }
  async function logout({ refreshToken, clientProof, actor } = {}) {
    requireEnabled();
    return sessionService().revoke({ refreshToken, clientProof, actor });
  }
  return { register, login, verifyToken, refreshToken, logout };
}
module.exports = { ...createAuthService(), createAuthService };
