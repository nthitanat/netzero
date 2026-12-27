const { createLineService } = require('./LineService');

const input = { actor: { userId: 7 }, phoneNumber: '0812345678', address: '1 Main Road' };

function setup({ hasLink = true } = {}) {
  const tx = { execute: jest.fn() };
  const calls = [];
  const userService = {
    updateContact: jest.fn(async (contact) => {
      calls.push('user');
      return { userId: 7, phoneNumber: contact.phoneNumber, address: contact.address };
    })
  };
  const links = {
    updateContactLineId: jest.fn(async () => {
      calls.push('link');
      return hasLink;
    })
  };
  const withTransaction = jest.fn((work) => work(tx));
  const service = createLineService({ userService, links, withTransaction });
  return { service, tx, calls, userService, links, withTransaction };
}

test('without a LINE ID only the account is updated', async () => {
  const fixture = setup();
  const result = await fixture.service.updateContact(input);
  expect(fixture.userService.updateContact.mock.calls).toEqual([[input]]);
  expect(fixture.links.updateContactLineId).not.toHaveBeenCalled();
  expect(fixture.withTransaction).not.toHaveBeenCalled();
  expect(result).not.toHaveProperty('contactLineId');
});

test('the LINE ID and the account are saved in one transaction, link row first', async () => {
  const fixture = setup();
  const result = await fixture.service.updateContact({ ...input, contactLineId: 'somchai.j' });
  expect(fixture.links.updateContactLineId).toHaveBeenCalledWith(
    { userId: 7, contactLineId: 'somchai.j' },
    { tx: fixture.tx }
  );
  expect(fixture.userService.updateContact).toHaveBeenCalledWith(input, { tx: fixture.tx });
  expect(fixture.calls).toEqual(['link', 'user']);
  expect(result.contactLineId).toBe('somchai.j');
});

test.each(['', null])('a cleared LINE ID (%j) is stored as none', async (contactLineId) => {
  const fixture = setup();
  const result = await fixture.service.updateContact({ ...input, contactLineId });
  expect(fixture.links.updateContactLineId.mock.calls[0][0].contactLineId).toBeNull();
  expect(result.contactLineId).toBeNull();
});

test('an account without a LINE link is refused before anything is saved', async () => {
  const fixture = setup({ hasLink: false });
  await expect(
    fixture.service.updateContact({ ...input, contactLineId: 'somchai.j' })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(fixture.userService.updateContact).not.toHaveBeenCalled();
});
