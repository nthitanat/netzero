const UserService = require('./UserService');
const LineAccountLink = require('../models/LineAccountLink');
const { withTransaction: mainTransaction } = require('../config/database');
const { applicationError } = require('../errors/applicationError');
const { blankToNull } = require('../utils/contactFields');

// What the LINE routes do outside sign-in. The phone number and address belong to the person's own
// account, so that work is UserService's; the LINE ID they typed belongs to their LINE link.
function createLineService({
  userService = UserService,
  links = LineAccountLink,
  withTransaction = mainTransaction
} = {}) {
  // Without `contactLineId` the saved LINE ID stays as it is.
  async function updateContact({ actor, phoneNumber, address, contactLineId }) {
    const contact = { actor, phoneNumber, address };
    if (contactLineId === undefined) return userService.updateContact(contact);
    const saved = { userId: actor.userId ?? actor.id, contactLineId: blankToNull(contactLineId) };
    // Lock order: the link row, then the user row, as sign-in and connect take them.
    return withTransaction(async (tx) => {
      if (!(await links.updateContactLineId(saved, { tx }))) {
        throw applicationError('NOT_FOUND', 'LINE account not found');
      }
      const user = await userService.updateContact(contact, { tx });
      return { ...user, contactLineId: saved.contactLineId };
    });
  }

  return Object.freeze({ updateContact });
}

module.exports = { createLineService, ...createLineService() };
