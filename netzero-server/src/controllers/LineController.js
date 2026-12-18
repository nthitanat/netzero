const LineService = require('../services/LineService');
const { sendSuccess } = require('../middleware/response');
const { serializeContact } = require('./lineSerializer');

async function updateContact(req, res) {
  const { phoneNumber, address } = req.validated.body;
  const user = await LineService.updateContact({ actor: req.user, phoneNumber, address });
  return sendSuccess(res, { message: 'Contact details saved', data: serializeContact(user) });
}

module.exports = { updateContact };
