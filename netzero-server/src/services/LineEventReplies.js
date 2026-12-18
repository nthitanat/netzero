// Sending for the LINE event service (design 6.5, 6.11): one reply per event with its reply
// token, under the line-messaging breaker; group replies tag the asker first; product carousels
// carry fresh order tickets for the asker only.
const { capText } = require('../utils/lineText');
const { buildProductCarousel, mentionLine } = require('../utils/lineFlexMessages');
const { seconds, safeCode } = require('./LineEventRunner');

const REPLY_CHARS = 1000;
const SEARCH_MAX = 5;
const CATALOG_MAX = 10;
const TEXT = Object.freeze({
  busy: 'The assistant is busy right now. Please try again.',
  stillAnswering: 'Still answering your last message.',
  wait: 'Please wait a few minutes before asking again.',
  textOnly: 'I can read text messages only.',
  empty: 'Ask me about NetZero products.',
  unsupported: 'Sorry, I could not show that. Please try again.',
  products: 'Here are some products.'
});

const toMessage = (message) =>
  typeof message === 'string' ? { type: 'text', text: message } : message;

// In a group the first message is a text line tagging the asker (LINE cannot tag inside Flex).
function withMention(userId, messages) {
  const [first, ...rest] = messages;
  if (first?.type === 'text') return [mentionLine({ userId, text: first.text }), ...rest];
  return [mentionLine({ userId, text: TEXT.products }), ...messages];
}

function createLineReplies({
  messaging,
  breakers,
  tickets,
  read,
  withTransaction,
  models,
  clock,
  liffAppUrl,
  log,
  recordSafely
}) {
  const fail = (item, message, error) =>
    log('warn', message, { correlationId: item.correlationId, code: safeCode(error) });

  async function productMessages(item, products, max) {
    const shown = (Array.isArray(products) ? products : []).slice(0, max);
    const ticketIds = new Map();
    for (const product of shown) {
      try {
        const { ticketId } = await tickets.createTicket({
          lineUserId: item.userId,
          productId: product?.productId ?? product?.id,
          quantity: 1
        });
        ticketIds.set(product, ticketId);
      } catch (error) {
        fail(item, 'LINE ticket failed', error); // the card is shown without a Reserve button
      }
    }
    const carousel = buildProductCarousel(shown, {
      liffBase: liffAppUrl,
      ticketFor: (product) => ticketIds.get(product) || null,
      max
    });
    return carousel ? [carousel] : [];
  }

  // Task 15 renders text and products; Task 17 adds the remaining result kinds.
  async function render(item, result) {
    if (result?.kind === 'text' && typeof result.text === 'string' && result.text) {
      return [capText(result.text, REPLY_CHARS)];
    }
    if (result?.kind === 'products') {
      const cards = await productMessages(item, result.products, SEARCH_MAX);
      if (cards.length) return [TEXT.products, ...cards];
    }
    return [TEXT.unsupported];
  }

  // The fixed busy text, plus the code-built catalog when asked (no AI needed).
  async function sendBusy(item, signal, { catalog = false } = {}) {
    let cards = [];
    if (catalog && typeof read?.listCatalog === 'function') {
      try {
        cards = await productMessages(item, await read.listCatalog(), CATALOG_MAX);
      } catch (error) {
        fail(item, 'LINE catalog failed', error);
      }
    }
    return send(item, signal, [TEXT.busy, ...cards]);
  }

  // True when LINE took the reply. A failure or a missed deadline is logged by code and dropped.
  async function send(item, signal, list) {
    if (signal.aborted || clock.now() >= item.deadlineAt) {
      fail(item, 'LINE reply dropped', { code: 'LINE_DEADLINE' });
      return false;
    }
    const plain = list.map(toMessage);
    const messages = item.isGroup ? withMention(item.userId, plain) : plain;
    const breaker = breakers['line-messaging'];
    let ticket;
    try {
      ticket = await breaker.permit();
    } catch (error) {
      fail(item, 'LINE reply dropped', error);
      return false;
    }
    let sentMessageIds;
    try {
      ({ sentMessageIds } = await messaging.reply({ replyToken: item.replyToken, messages }));
      recordSafely(breaker, ticket, null);
    } catch (error) {
      recordSafely(breaker, ticket, error);
      fail(item, 'LINE reply dropped', error);
      return false;
    }
    // Group messages only: a Reply to one of them is addressed to the bot.
    if (item.isGroup && Array.isArray(sentMessageIds) && sentMessageIds.length) {
      const record = { messageIds: sentMessageIds, conversationKey: item.key };
      try {
        await withTransaction((tx) =>
          models.botMessages.insertMany({ ...record, sentAt: seconds(clock.now()) }, { tx })
        );
      } catch (error) {
        fail(item, 'LINE bot message save failed', error);
      }
    }
    return true;
  }

  return { send, sendBusy, render };
}

module.exports = { createLineReplies, TEXT };
