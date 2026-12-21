const { requireLineRuntime } = require('../config/lineRuntime');
const { sendSuccess } = require('../middleware/response');

// Hands the verified events to the event service without waiting for any AI work, then answers
// 200 at once. `accept(events)` is synchronous; anything it starts runs in the background. While
// the event service is not built yet, the events are dropped with the same 200.
async function receive(req, res) {
  const { events } = req.validated.body;
  const accepted = requireLineRuntime().events?.accept(events);
  if (typeof accepted?.then === 'function') {
    // Never an unhandled rejection; the reason may hold message text, so it is not logged.
    Promise.resolve(accepted).catch(() => console.warn('LINE webhook events failed'));
  }
  return sendSuccess(res, { message: 'Received' });
}

// The feature is off: the body was read (bounded) and is ignored, so LINE stops redelivering.
async function ignore(req, res) {
  return sendSuccess(res, { message: 'Received' });
}

module.exports = { receive, ignore };
