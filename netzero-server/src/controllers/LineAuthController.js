const { requireLineRuntime } = require('../config/lineRuntime');
const { sendSuccess } = require('../middleware/response');
const { serializeSession } = require('./userSerializer');
const { serializeConnect, serializeLinkStatus } = require('./lineSerializer');

// Each handler makes one account-service call. `requireLineRuntime` throws AUTH_NOT_READY (503)
// while the feature is off.
const accounts = () => requireLineRuntime().accounts;

async function session(req, res) {
  const result = await accounts().signIn({ idToken: req.validated.body.idToken });
  return sendSuccess(res, { message: 'Login successful', data: serializeSession(result) });
}

async function account(req, res) {
  const { idToken, contact } = req.validated.body;
  const result = await accounts().createAutomaticAccount({ idToken, contact });
  return sendSuccess(res, {
    message: 'LINE account created',
    data: serializeSession(result),
    statusCode: 201
  });
}

async function connect(req, res) {
  const { idToken, confirm } = req.validated.body;
  const result = await accounts().connect({ actor: req.user, idToken, confirm });
  return sendSuccess(res, { message: 'LINE account connected', data: serializeConnect(result) });
}

async function undo(req, res) {
  const { idToken, undoId } = req.validated.body;
  const result = await accounts().undo({ idToken, undoId });
  return sendSuccess(res, {
    message: 'LINE connection undone',
    data: { restored: result.restored }
  });
}

async function status(req, res) {
  const result = await accounts().readStatus({ actor: req.user });
  return sendSuccess(res, { message: 'LINE link status', data: serializeLinkStatus(result) });
}

async function unlink(req, res) {
  const result = await accounts().unlink({
    actor: req.user,
    password: req.validated.body.password
  });
  return sendSuccess(res, {
    message: 'LINE account unlinked',
    data: { unlinked: result.unlinked }
  });
}

module.exports = { session, account, connect, undo, status, unlink };
