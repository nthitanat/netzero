// Replies built by code with no AI call (design 7.3): the follow welcome, the rich-menu taps and
// the display results of the assistant (a reservation form, the person's own reservations).
// Order tickets are made here only for input that passed the checks below.
const {
  buildProductCarousel,
  buildReservationList,
  buildLinkButton
} = require('../utils/lineFlexMessages');
const { safeCode } = require('./LineEventRunner');

const CATALOG_MAX = 10;
const MAX_QUANTITY = 99;
const USER_ID = /^U[0-9a-f]{32}$/;
const TEXT = Object.freeze({
  products: 'Here are some products.',
  unsupported: 'Sorry, I could not show that. Please try again.',
  noProducts: 'There are no products to show right now.',
  unavailable: "That product isn't available to reserve.",
  priceOnRequest: "This product's price is on request. Please contact the seller.",
  reserve: 'Tap Reserve to review your order. The button works for you only.',
  welcome:
    'Welcome to NetZero! Ask me about our products, or use the menu below. ' +
    'Your messages are processed by an AI service, so please do not send passwords or ' +
    'other private details.',
  help:
    'Ask me about NetZero products, in Thai or English. In a private chat just type. ' +
    'In a group, tag me or use Reply on my message, so I know you are talking to me.'
});

const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
// The AI picks the amount; it is kept inside what one order allows.
const clampQuantity = (value) => {
  const whole = Math.trunc(Number(value));
  return Number.isFinite(whole) ? Math.min(MAX_QUANTITY, Math.max(1, whole)) : 1;
};

// `reads(signal)` gives the read service under the pipeline's main-pool cap (LineEventService).
function createCodeReplies({ reads, tickets, liffBase, log }) {
  const fail = (item, message, error) =>
    log('warn', message, { correlationId: item.correlationId, code: safeCode(error) });

  // One order ticket per product that passes validation; an invalid one is skipped, so the
  // ticket service never sees a bad id, quantity or LINE id.
  async function ticketsFor(item, products, quantity) {
    const ticketIds = new Map();
    if (!USER_ID.test(item.userId)) return ticketIds;
    for (const product of products) {
      if (product?.priceOnRequest === true) continue; // never reserved, so no ticket
      const productId = product?.productId ?? product?.id;
      if (!isPositiveInteger(productId) || !isPositiveInteger(quantity)) continue;
      if (quantity > MAX_QUANTITY) continue;
      try {
        const { ticketId } = await tickets.createTicket({
          lineUserId: item.userId,
          productId,
          quantity
        });
        ticketIds.set(product, ticketId);
      } catch (error) {
        fail(item, 'LINE ticket failed', error); // the card is shown without a Reserve button
      }
    }
    return ticketIds;
  }

  async function productMessages(item, products, max, quantity = 1) {
    const shown = (Array.isArray(products) ? products : []).slice(0, max);
    const ticketIds = await ticketsFor(item, shown, quantity);
    const carousel = buildProductCarousel(shown, {
      liffBase,
      ticketFor: (product) => ticketIds.get(product) || null,
      max
    });
    return carousel ? [carousel] : [];
  }

  async function openReservation(item, result, signal) {
    const productId = result?.productId;
    if (!isPositiveInteger(productId)) return [TEXT.unsupported];
    let product;
    try {
      product = await reads(signal).getProduct(productId);
    } catch (error) {
      fail(item, 'LINE product lookup failed', error);
      return [TEXT.unsupported];
    }
    if (!product || (product.type !== undefined && product.type !== 'market')) {
      return [TEXT.unavailable];
    }
    if (product.priceOnRequest === true) return [TEXT.priceOnRequest];
    const ticketIds = await ticketsFor(item, [product], clampQuantity(result.quantity));
    if (ticketIds.size === 0) return [TEXT.unsupported];
    const card = buildProductCarousel([product], {
      liffBase,
      ticketFor: (shown) => ticketIds.get(shown) || null,
      max: 1
    });
    return [TEXT.reserve, card];
  }

  // `reservations` is null for a sender with no linked account (design 6.2). Never shown in a
  // group: it is the person's private data.
  function ownReservations(item, reservations) {
    if (item.isGroup) return [TEXT.unsupported];
    if (reservations === null) return [buildLinkButton({ liffBase })];
    if (!Array.isArray(reservations)) return [TEXT.unsupported];
    return [buildReservationList(reservations, { liffBase })];
  }

  async function catalog(item, signal) {
    const cards = await productMessages(item, await reads(signal).listCatalog(), CATALOG_MAX);
    return cards.length ? [TEXT.products, ...cards] : [TEXT.noProducts];
  }

  // The messages for a follow or a rich-menu tap, or null for an unknown action.
  async function forAction(item, signal) {
    try {
      switch (item.action) {
        case 'follow':
          return [TEXT.welcome, buildLinkButton({ liffBase })];
        case 'link':
          return [buildLinkButton({ liffBase })];
        case 'help':
          return [TEXT.help];
        case 'catalog':
          return await catalog(item, signal);
        case 'my_reservations':
          return ownReservations(item, await reads(signal).readOwnReservations(item.userId));
        default:
          return null;
      }
    } catch (error) {
      fail(item, 'LINE code reply failed', error);
      return [TEXT.unsupported];
    }
  }

  return { forAction, openReservation, ownReservations, productMessages };
}

module.exports = { createCodeReplies, CODE_TEXT: TEXT };
