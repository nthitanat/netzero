const crypto = require('node:crypto');
const LineOrderTicket = require('../models/LineOrderTicket');
const LineAccountLink = require('../models/LineAccountLink');
const User = require('../models/User');
const { classifyLink } = require('./LineAccountService');
const { applicationError } = require('../errors/applicationError');

// Each Reserve button belongs to one person (design 6.10, S9).
const TICKET_LIFETIME_SECONDS = 30 * 60;
const TICKET_BYTES = 32;
const TICKET_ID = /^[A-Za-z0-9_-]{43}$/;
const MAX_LINE_USER_ID = 64;

// Unknown, used, expired and mismatched tickets all answer "expired", so a reply never reveals
// whether a ticket id exists.
const expired = () =>
  applicationError('ORDER_TICKET_EXPIRED', 'This order form has expired. Ask the bot again.');
const notYours = () =>
  applicationError(
    'ORDER_TICKET_NOT_YOURS',
    'This order form was made for someone else. Tag the bot to get your own.'
  );
const hashTicketId = (ticketId) => crypto.createHash('sha256').update(ticketId).digest('hex');
const isPositiveId = (value) => Number.isSafeInteger(value) && value > 0;

function isSpent(ticket, now) {
  return ticket.usedAt !== null || ticket.expiresAt <= now;
}

// `withTransaction` is the assistant's own pool (tickets are created from webhook work);
// `consumeWithinTransaction` uses the caller's transaction instead. `login.verifyIdToken` is the
// account service's breaker-wrapped verification, so there is one LINE Login breaker path.
function createLineOrderTicketService({
  withTransaction,
  tickets = LineOrderTicket,
  links = LineAccountLink,
  users = User,
  login,
  clock = () => Math.floor(Date.now() / 1000),
  randomBytes = crypto.randomBytes
} = {}) {
  async function createTicket({ lineUserId, productId, quantity }) {
    if (
      typeof lineUserId !== 'string' ||
      lineUserId.length === 0 ||
      lineUserId.length > MAX_LINE_USER_ID ||
      !isPositiveId(productId) ||
      !isPositiveId(quantity)
    ) {
      throw applicationError('VALIDATION', 'Invalid order form request');
    }
    const ticketId = randomBytes(TICKET_BYTES).toString('base64url');
    const expiresAt = clock() + TICKET_LIFETIME_SECONDS;
    await withTransaction((tx) =>
      tickets.insert(
        { id: hashTicketId(ticketId), lineUserId, productId, quantity, expiresAt },
        { tx }
      )
    );
    return { ticketId, expiresAt };
  }

  // Read-only. The ID token is verified first, outside any transaction, so an unverified caller
  // cannot learn anything about a ticket.
  async function checkTicket({ ticketId, idToken }) {
    const { lineUserId } = await login.verifyIdToken(idToken);
    if (typeof ticketId !== 'string' || !TICKET_ID.test(ticketId)) throw expired();
    const ticket = await withTransaction((tx) => tickets.findById(hashTicketId(ticketId), { tx }));
    if (!ticket) throw expired();
    if (ticket.lineUserId !== lineUserId) throw notYours();
    if (isSpent(ticket, clock())) throw expired();
    return { productId: ticket.productId, quantity: ticket.quantity, expiresAt: ticket.expiresAt };
  }

  // Runs inside the reservation's transaction. Lock order: the ticket row, the user's link row,
  // then the user row (link before user, as sign-in and connect lock them). The link lock also
  // serializes one person's LINE reservations, so their pending count cannot race. Only a live
  // link may spend a ticket: not an inactive account, an admin or changed credentials.
  async function consumeWithinTransaction({ ticketId, userId, productId, tx }) {
    if (!tx || typeof tx.execute !== 'function') {
      throw new Error('Consuming an order ticket requires the caller transaction');
    }
    if (typeof ticketId !== 'string' || !TICKET_ID.test(ticketId)) throw expired();
    const id = hashTicketId(ticketId);
    const ticket = await tickets.findById(id, { tx, lock: true });
    if (!ticket) throw expired();
    const link = await links.findByUserId(userId, { tx, lock: true });
    if (!link || link.lineUserId !== ticket.lineUserId) throw notYours();
    const user = await users.lockAuthState({ userId, tx });
    if (classifyLink(link, user) !== 'live') throw notYours();
    const now = clock();
    if (ticket.productId !== productId || isSpent(ticket, now)) throw expired();
    if (!(await tickets.markUsed({ id, usedAt: now }, { tx }))) throw expired();
  }

  return Object.freeze({ createTicket, checkTicket, consumeWithinTransaction });
}

module.exports = { createLineOrderTicketService };
