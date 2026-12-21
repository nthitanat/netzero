const UserService = require('./UserService');

// What the LINE routes do outside sign-in. Contact details belong to the person's own account, so
// the work is UserService's; this is the one entry the LINE controller calls.
async function updateContact({ actor, phoneNumber, address }) {
  return UserService.updateContact({ actor, phoneNumber, address });
}

module.exports = { updateContact };
