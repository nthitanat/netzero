const bcrypt = require('bcryptjs');
let passwordHash;
beforeAll(async () => { passwordHash = await bcrypt.hash('correct-password', 4); });
function fixture({ lineOnly = false } = {}) {
  let transactionActive = false;
  const user = { userId: 7, email: 'buyer@example.test', role: 'user', isActive: true,
    passwordHash, credentialGeneration: 0 };
  const users = { emailExists: jest.fn().mockResolvedValue(false), insert: jest.fn().mockResolvedValue(7),
    findByEmail: jest.fn().mockImplementation(async () => user), findById: jest.fn().mockResolvedValue(user),
    updateLastLogin: jest.fn().mockResolvedValue(true) };
  const sessions = { issue: jest.fn().mockImplementation(async ({ clientId, tx }) => {
    if (!transactionActive || !tx) throw new Error('session escaped registration/login transaction');
    return { token: 'access', accessToken: 'access', refreshToken: 'refresh', user: { userId: 7, role: 'user' }, clientId };
  }) };
  const withTransaction = async operation => { transactionActive = true; try { return await operation({ marker: 'tx' }); } finally { transactionActive = false; } };
  const links = { isLineOnlyUser: jest.fn().mockResolvedValue(lineOnly) };
  const compare = jest.fn(bcrypt.compare);
  const service = require('./AuthService').createAuthService({ users, sessions, withTransaction, links,
    isEnabled: () => true,
    bcryptSaltRounds: 4, passwordHasher: { compare, hash: async (...args) => {
      if (transactionActive) throw new Error('password hash held a database transaction');
      return bcrypt.hash(...args);
    } } });
  return { service, users, sessions, links, compare };
}
test('registration hashes outside locks and issues only a public buyer session in the same transaction', async () => {
  const { service, users, sessions } = fixture();
  const result = await service.register({ data: { email: 'buyer@example.test', password: 'correct-password',
    firstName: 'Test', lastName: 'Buyer', role: 'admin', clientId: 'glocal-netzero-session' } });
  expect(result.accessToken).toBe(result.token); expect(result.refreshToken).toBe('refresh');
  expect(users.insert.mock.calls[0][0].role).toBe('user');
  expect(sessions.issue.mock.calls[0][0].clientId).toBe('netzero-public');
});
test('wrong password cannot start session issuance', async () => {
  const { service, sessions } = fixture();
  await expect(service.login({ email: 'buyer@example.test', password: 'wrong' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  expect(sessions.issue).not.toHaveBeenCalled();
});
test('successful password proof carries its observed generation into locked issuance', async () => {
  const { service, sessions } = fixture();
  await service.login({ email: 'buyer@example.test', password: 'correct-password' });
  expect(sessions.issue.mock.calls[0][0].expectedCredentialGeneration).toBe(0);
});
test('login with a line-only account\'s email fails as invalid credentials', async () => {
  const wrong = fixture();
  const wrongFailure = await wrong.service.login({ email: 'buyer@example.test', password: 'wrong' }).catch(error => error);
  const { service, sessions, links, compare } = fixture({ lineOnly: true });
  const failure = await service.login({ email: 'buyer@example.test', password: 'correct-password' }).catch(error => error);
  expect(failure).toMatchObject({ code: 'UNAUTHORIZED', message: wrongFailure.message });
  expect(compare).toHaveBeenCalledTimes(1);
  expect(links.isLineOnlyUser).toHaveBeenCalledWith(7, { tx: { marker: 'tx' } });
  expect(sessions.issue).not.toHaveBeenCalled();
});
test('an ordinary account still signs in after the line-only check', async () => {
  const { service, sessions, links } = fixture();
  await service.login({ email: 'buyer@example.test', password: 'correct-password' });
  expect(links.isLineOnlyUser).toHaveBeenCalledTimes(1);
  expect(sessions.issue).toHaveBeenCalledTimes(1);
});
