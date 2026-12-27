const { createPasswordUpdater, createContactUpdater } = require('./UserService');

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

describe('updateContact', () => {
  function contactFixture({ updated = true, found = true } = {}) {
    const row = { userId: 7, firstName: 'A', phoneNumber: '0812345678', address: 'Bangkok' };
    const users = {
      updateById: jest.fn().mockResolvedValue(updated),
      findById: jest.fn().mockResolvedValue(found ? row : null)
    };
    return { users, updateContact: createContactUpdater({ users }), row };
  }

  test('updates only phoneNumber and address for the actor and returns the user', async () => {
    const { users, updateContact, row } = contactFixture();
    const tx = { execute: jest.fn() };
    const result = await updateContact(
      {
        actor: { userId: 7, role: 'user', client_id: 'netzero-line-liff' },
        phoneNumber: '0812345678',
        address: 'Bangkok',
        userId: 99,
        firstName: 'Mallory',
        role: 'admin'
      },
      { tx }
    );
    expect(users.updateById).toHaveBeenCalledTimes(1);
    expect(users.updateById).toHaveBeenCalledWith(
      7,
      { phoneNumber: '0812345678', address: 'Bangkok' },
      { tx }
    );
    expect(users.findById).toHaveBeenCalledWith(7, { tx });
    expect(result).toBe(row);
  });

  test('accepts the id from either token field', async () => {
    const { users, updateContact } = contactFixture();
    await updateContact({ actor: { id: 5 }, phoneNumber: null, address: '' });
    expect(users.updateById).toHaveBeenCalledWith(
      5,
      { phoneNumber: null, address: '' },
      { tx: undefined }
    );
  });

  test('an account that is gone is NOT_FOUND and nothing is read back', async () => {
    const { users, updateContact } = contactFixture({ updated: false });
    await expect(
      updateContact({ actor: { userId: 7 }, phoneNumber: '1', address: 'x' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(users.findById).not.toHaveBeenCalled();
  });
});
