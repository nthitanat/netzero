const LineService = require('../services/LineService');
const { requireLineRuntime } = require('../config/lineRuntime');
const { sendSuccess } = require('../middleware/response');
const { serializeContact, serializeOrderTicket } = require('./lineSerializer');

async function updateContact(req, res) {
  const { phoneNumber, address, contactLineId } = req.validated.body;
  const user = await LineService.updateContact({
    actor: req.user,
    phoneNumber,
    address,
    contactLineId
  });
  return sendSuccess(res, { message: 'Contact details saved', data: serializeContact(user) });
}

// `requireLineRuntime` throws AUTH_NOT_READY (503) while the feature is off.
async function checkOrderTicket(req, res) {
  const { ticketId, idToken } = req.validated.body;
  const ticket = await requireLineRuntime().tickets.checkTicket({ ticketId, idToken });
  return sendSuccess(res, { message: 'Order form is valid', data: serializeOrderTicket(ticket) });
}

module.exports = { updateContact, checkOrderTicket };
