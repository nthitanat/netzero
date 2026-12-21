const config = require('../config/env');
const { capText } = require('../utils/lineText');

// The assistant's only read path (design 6.3). It exports read functions only and calls only an
// allow-listed set of named functions (checked by assistantBoundary.test.js): public product
// search and details, getMyReservations, the user's display name and resolveLinkedUser. All of
// them use the main pool. Identity comes only from the LINE user id the caller passes.
const SEARCH_MAX = 5;
const CATALOG_MAX = 10;
const SEARCH_CHARS = 100;
const DESCRIPTION_CHARS = 300;
const MARKET = 'market';

const isId = (value) => Number.isSafeInteger(value) && value > 0;
const isLineId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 64;

function money(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function communityName(community) {
  if (!community || typeof community !== 'object') return undefined;
  const name = [community.nameEn, community.nameTh].find((v) => typeof v === 'string' && v.trim());
  return name ? name.trim() : undefined;
}

function dateText(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  return typeof value === 'string' && value ? value : null;
}

// `products`, `reservations` and `users` default to the module services; they are loaded when
// the service is built, so this file adds no load-time cycle through config/lineRuntime.
function createAssistantReadService({
  products = require('./ProductService'),
  reservations = require('./ReservationService'),
  users = require('./UserService'),
  accounts,
  publicApiBase = config.publicApiBase,
  imageReadsEnabled = config.productImages?.readsEnabled === true
}) {
  // The public thumbnail URL, built the same way the website's product serializer builds it.
  function imageUrl(product) {
    const image = (Array.isArray(product.images) ? product.images : []).find(
      (row) => row?.role === 'thumbnail'
    );
    if (imageReadsEnabled && !image) return undefined;
    const url = `${publicApiBase}/products/${product.productId}/thumbnail`;
    return isId(image?.version) ? `${url}?v=${image.version}` : url;
  }

  // The product shape the Flex builders read. The Product model now has a Thai unit (`unitTh`),
  // but the assistant replies in English and shows no unit, so none is given. A price-on-request
  // product is stored at price 0; the card carries `priceOnRequest` and no price instead.
  function toCard(product) {
    const onRequest = product.priceOnRequest === true;
    const card = {
      productId: product.productId,
      name: capText(String(product.title ?? ''), 200),
      price: onRequest ? null : money(product.price),
      stockQuantity: Number.isSafeInteger(product.stockQuantity) ? product.stockQuantity : 0
    };
    if (onRequest) card.priceOnRequest = true;
    const community = communityName(product.community);
    if (community) Object.assign(card, { communityName: community, community });
    const url = imageUrl(product);
    if (url) card.imageUrl = url;
    return card;
  }

  const marketCards = (rows, max) =>
    (Array.isArray(rows) ? rows : [])
      .filter((product) => product?.type === MARKET && isId(product.productId))
      .slice(0, max)
      .map(toCard);

  async function searchProducts(text) {
    const searchTerm = Array.from(typeof text === 'string' ? text.trim() : '')
      .slice(0, SEARCH_CHARS)
      .join('');
    if (!searchTerm) return [];
    const rows = await products.searchProducts({
      searchTerm,
      filters: { type: MARKET, limit: SEARCH_MAX, offset: 0 }
    });
    return marketCards(rows, SEARCH_MAX);
  }

  async function getProduct(productId) {
    if (!isId(productId)) return null;
    let product;
    try {
      product = await products.getProductById({ productId });
    } catch (error) {
      if (error?.code === 'NOT_FOUND') return null;
      throw error;
    }
    if (product?.type !== MARKET) return null;
    return {
      ...toCard(product),
      description: capText(String(product.description ?? ''), DESCRIPTION_CHARS)
    };
  }

  // The busy and breaker-open catalog: the latest in-stock market products.
  async function listCatalog() {
    const rows = await products.listProducts({
      filters: { type: MARKET, inStock: true, limit: CATALOG_MAX, offset: 0 }
    });
    return marketCards(rows, CATALOG_MAX);
  }

  async function linkedActor(lineUserId) {
    if (!isLineId(lineUserId)) return null;
    const user = await accounts.resolveLinkedUser(lineUserId);
    return user && isId(user.userId) ? { userId: user.userId, role: user.role } : null;
  }

  // The sender's own reservations, or null when the sender has no live linked account (the
  // caller then offers the Link button). No address, email, phone or notes are returned.
  async function readOwnReservations(lineUserId) {
    const actor = await linkedActor(lineUserId);
    if (!actor) return null;
    const rows = await reservations.getMyReservations({ actor });
    return (Array.isArray(rows) ? rows : []).map((reservation) => {
      const item = {
        reservationId: reservation.reservationId,
        productName: capText(String(reservation.product?.title ?? ''), 200),
        quantity: reservation.quantity,
        reservedUnitPrice: money(reservation.reservedUnitPrice),
        optionOfDelivery: reservation.optionOfDelivery ?? null,
        date: dateText(reservation.pickupDate) ?? dateText(reservation.createdAt)
      };
      if (typeof reservation.event?.title === 'string' && reservation.event.title) {
        item.eventTitle = capText(reservation.event.title, 200);
      }
      item.status = reservation.status;
      return item;
    });
  }

  // The first name, for the greeting on the first private turn; null when unknown.
  async function readOwnName(lineUserId) {
    const actor = await linkedActor(lineUserId);
    if (!actor) return null;
    const user = await users.getCurrentUser({ actor });
    const name = typeof user?.firstName === 'string' ? user.firstName.trim() : '';
    return name || null;
  }

  return Object.freeze({
    searchProducts,
    getProduct,
    listCatalog,
    readOwnReservations,
    readOwnName
  });
}

module.exports = { createAssistantReadService };
