const bcrypt = require('bcryptjs');
let passwordHash;
beforeAll(async () => { passwordHash = await bcrypt.hash('correct-password', 4); });
function fixture() {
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
  const service = require('./AuthService').createAuthService({ users, sessions, withTransaction, isEnabled: () => true,
    bcryptSaltRounds: 4, passwordHasher: { compare: bcrypt.compare, hash: async (...args) => {
      if (transactionActive) throw new Error('password hash held a database transaction');
      return bcrypt.hash(...args);
    } } });
  return { service, users, sessions };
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
