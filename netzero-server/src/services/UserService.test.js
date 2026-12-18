const { createPasswordUpdater } = require('./UserService');

function fixture({ lineOnly = false, compare = true } = {}) {
  const observed = { userId: 7, isActive: true, credentialGeneration: 0, passwordHash: 'hash' };
  const users = {
    findById: jest.fn().mockResolvedValue(observed),
    lockAuthState: jest.fn().mockResolvedValue(observed),
    updatePasswordHash: jest.fn().mockResolvedValue(true)
  };
  const links = { isLineOnlyUser: jest.fn().mockResolvedValue(lineOnly) };
  const passwordHasher = { compare: jest.fn().mockResolvedValue(compare), hash: jest.fn().mockResolvedValue('new') };
  const withTransaction = jest.fn(async operation => operation({ marker: 'tx' }));
  const userSessions = { revokeForUser: jest.fn().mockResolvedValue(1) };
  const update = createPasswordUpdater({ users, links, passwordHasher, withTransaction, userSessions,
    isEnabled: () => true });
  return { update, users, links, passwordHasher, withTransaction, userSessions };
}
const owner = { userId: 7, role: 'user' };
const request = { actor: owner, userId: 7, currentPassword: 'current', newPassword: 'new-password' };

test('password change on a line-only account is refused', async () => {
  const { update, passwordHasher, users, withTransaction, userSessions } = fixture({ lineOnly: true });
  await expect(update(request)).rejects.toMatchObject({
    code: 'FORBIDDEN', message: 'Password sign-in is not available for this account'
  });
  expect(passwordHasher.compare).toHaveBeenCalledTimes(1);
  expect(passwordHasher.hash).not.toHaveBeenCalled();
  expect(withTransaction).toHaveBeenCalledTimes(1); // only the line-only read, no password write
  expect(users.updatePasswordHash).not.toHaveBeenCalled();
  expect(userSessions.revokeForUser).not.toHaveBeenCalled();
});

test('an admin cannot set a password on a line-only account either', async () => {
  const { update, users } = fixture({ lineOnly: true });
  await expect(update({ ...request, actor: { userId: 1, role: 'admin' }, currentPassword: undefined }))
    .rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(users.updatePasswordHash).not.toHaveBeenCalled();
});

test('a wrong current password still reports the existing error first', async () => {
  const { update } = fixture({ lineOnly: true, compare: false });
  await expect(update(request)).rejects.toMatchObject({ code: 'UNAUTHORIZED', message: 'Current password is incorrect' });
});

test('an ordinary account still changes its password', async () => {
  const { update, users, userSessions } = fixture();
  await update(request);
  expect(users.updatePasswordHash).toHaveBeenCalledTimes(1);
  expect(userSessions.revokeForUser).toHaveBeenCalledTimes(1);
});
