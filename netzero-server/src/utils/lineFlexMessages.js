const { capText, capUnits } = require('./lineText');

// Pure builders for LINE messages. No I/O: callers pass products, reservations and a ticket
// function. Reserve and manage buttons carry only an opaque ticket or change id, never a LINE id.

const SEARCH_CAP = 5;
const LINE_CAROUSEL_MAX = 12;
const NAME_MAX = 40;
const ALT_TEXT_MAX = 400;
const IMAGE_URL_MAX = 2000;
const RESERVATION_ROWS_MAX = 10;

function liffUri(liffBase, hashRoute) {
  if (typeof liffBase !== 'string' || !/^https:\/\//.test(liffBase)) {
    throw new Error('liffBase must be an https URL');
  }
  return `${liffBase}#/liff/${hashRoute}`;
}

// LINE fetches hero images itself, so only a public https URL is useful.
function publicImageUrl(value) {
  if (typeof value !== 'string' || value.length > IMAGE_URL_MAX) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host)) return null;
    if (/\.(local|localhost|internal|lan)$/.test(host)) return null;
    return value;
  } catch {
    return null;
  }
}

function textBlock(text, extra = {}) {
  return { type: 'text', text, wrap: true, ...extra };
}

function uriButton(label, uri) {
  return {
    type: 'button',
    style: 'primary',
    action: { type: 'uri', label, uri }
  };
}

function footerWith(button) {
  return { type: 'box', layout: 'vertical', contents: [button] };
}

function communityName(product) {
  const community = product.community;
  if (typeof community === 'string') return community;
  return community?.nameEn || community?.nameTh || '';
}

function productBubble(product, { liffBase, ticketFor }) {
  const name = capText(product.name ?? product.title ?? '', NAME_MAX);
  const unit = product.unit ? ` / ${capText(String(product.unit), NAME_MAX)}` : '';
  const stock = Number(product.stockQuantity ?? product.stock ?? 0);
  const community = capText(communityName(product), NAME_MAX);
  const onRequest = product.priceOnRequest === true;
  const body = [
    textBlock(name, { weight: 'bold', size: 'md' }),
    textBlock(onRequest ? 'Price on request' : `฿${product.price}${unit}`, { size: 'sm' }),
    textBlock(stock > 0 ? `In stock: ${stock}` : 'Out of stock', { size: 'sm', color: '#666666' })
  ];
  if (community) body.push(textBlock(community, { size: 'xs', color: '#666666' }));

  const bubble = { type: 'bubble' };
  const image = publicImageUrl(product.imageUrl);
  if (image) {
    bubble.hero = {
      type: 'image',
      url: image,
      size: 'full',
      aspectRatio: '20:13',
      aspectMode: 'cover'
    };
  }
  bubble.body = { type: 'box', layout: 'vertical', contents: body };

  // A price-on-request product is never reserved, so it gets no button.
  const ticketId = onRequest ? null : ticketFor(product);
  if (ticketId) {
    const uri = liffUri(liffBase, `reserve?ticket=${encodeURIComponent(ticketId)}`);
    bubble.footer = footerWith(uriButton('Reserve', uri));
  }
  return { bubble, name };
}

// `max` is 5 for search (the default) and 10 for the catalog; LINE itself allows 12 bubbles.
// Returns null when there is nothing to show (LINE rejects an empty carousel).
function buildProductCarousel(products, { liffBase, ticketFor, max = SEARCH_CAP } = {}) {
  const cap = Math.max(1, Math.min(Number(max) || SEARCH_CAP, LINE_CAROUSEL_MAX));
  const shown = (Array.isArray(products) ? products : []).slice(0, cap);
  if (!shown.length) return null;
  const built = shown.map((product) => productBubble(product, { liffBase, ticketFor }));
  return {
    type: 'flex',
    altText: capUnits(`Products: ${built.map((item) => item.name).join(', ')}`, ALT_TEXT_MAX),
    contents: { type: 'carousel', contents: built.map((item) => item.bubble) }
  };
}

function singleBubbleMessage(altText, body, button) {
  return {
    type: 'flex',
    altText: capUnits(altText, ALT_TEXT_MAX),
    contents: {
      type: 'bubble',
      body: { type: 'box', layout: 'vertical', contents: body },
      footer: footerWith(button)
    }
  };
}

function buildReservationList(reservations, { liffBase } = {}) {
  const rows = (Array.isArray(reservations) ? reservations : []).slice(0, RESERVATION_ROWS_MAX);
  if (!rows.length) return { type: 'text', text: 'You have no reservations yet.' };
  const body = [textBlock('Your reservations', { weight: 'bold', size: 'md' })];
  for (const row of rows) {
    const name = capText(row.productName ?? row.title ?? row.name ?? '', NAME_MAX);
    const status = row.status ? ` (${capText(String(row.status), NAME_MAX)})` : '';
    body.push(textBlock(`${name} x ${row.quantity}${status}`, { size: 'sm' }));
  }
  return singleBubbleMessage(
    'Your reservations',
    body,
    uriButton('Manage', liffUri(liffBase, 'reservations'))
  );
}

function buildLinkButton({ liffBase } = {}) {
  return singleBubbleMessage(
    'Connect your NetZero account',
    [textBlock('Already have a NetZero or ASEM account? Connect it to this LINE.', { size: 'sm' })],
    uriButton('Connect account', liffUri(liffBase, 'link'))
  );
}

function buildUndoNotice({ liffBase, undoId, maskedAccount } = {}) {
  const account = capText(String(maskedAccount ?? ''), NAME_MAX);
  return singleBubbleMessage(
    'Your LINE was connected. Not you? Tap Undo.',
    [
      textBlock(`Your LINE was connected to the NetZero account ${account}.`, { size: 'sm' }),
      textBlock('Not you? Tap Undo.', { size: 'sm', weight: 'bold' })
    ],
    uriButton('Undo', liffUri(liffBase, `undo?change=${encodeURIComponent(undoId)}`))
  );
}

// textV2 replaces `{user}` with a real mention of `userId`.
function mentionLine({ userId, text }) {
  return {
    type: 'textV2',
    text: `{user} ${text}`,
    substitution: { user: { type: 'mention', mentionee: { type: 'user', userId } } }
  };
}

module.exports = {
  buildProductCarousel,
  buildReservationList,
  buildLinkButton,
  buildUndoNotice,
  mentionLine
};
