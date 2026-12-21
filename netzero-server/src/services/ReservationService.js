const config = require('../config/env');
const Reservation = require('../models/ProductReservation');
const ReservationStock = require('../models/ReservationStock');
const { withTransaction } = require('../config/database');
const Event = require('../models/Event');
const { applicationError } = require('../errors/applicationError');
const { getClientPolicy } = require('../security/clientPolicy');
const { requireLineRuntime } = require('../config/lineRuntime');
const {
  canManageProduct,
  assertCanManageEvent,
  isProductCreatorOrHead,
  isProductManager,
  listHeadCommunityIds
} = require('./CommunityAccessService');

const DEFAULT_PAGE_SIZE = config.pagination.defaultPageSize;
const MAX_PAGE_SIZE = config.pagination.maxPageSize;
const STATUS = Object.freeze({
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
  CANCELLED: 'cancelled'
});
// Pending reservations one buyer-only (LINE) account may hold (design S8).
const BUYER_ONLY_PENDING_LIMIT = 5;

function actorId(actor) {
  return actor.userId ?? actor.id;
}

function isAdmin(actor) {
  return actor.role === 'admin';
}

// P18: the seller side of a reservation is anyone who can manage its product.
async function canAccessReservation(actor, reservation, context) {
  if (isAdmin(actor) || reservation.customerId === actorId(actor)) return true;
  return canManageProduct({ actor, product: reservation.product }, context);
}

async function assertCanAccess(actor, reservation, context) {
  if (!(await canAccessReservation(actor, reservation, context))) {
    throw applicationError('FORBIDDEN', 'Access denied');
  }
}

async function assertSellerSide(actor, reservation, context) {
  if (!(await canManageProduct({ actor, product: reservation.product }, context))) {
    throw applicationError(
      'FORBIDDEN',
      'Access denied. Only product owner can update reservation status'
    );
  }
}

// O1: event managers see buyer details only for products they manage.
function withoutBuyerDetails(reservation) {
  return {
    ...reservation,
    customerId: null,
    customer: null,
    owner: null,
    shippingAddress: null,
    note: null,
    userNote: null,
    sellerNote: null,
    pickupDate: null,
    reservedUnitPrice: null
  };
}

async function requireReservation(reservationId, context) {
  const reservation = await Reservation.findById(reservationId, context);
  if (!reservation) throw applicationError('NOT_FOUND', 'Reservation not found');
  return reservation;
}

async function requireLockedReservation(reservationId, tx) {
  if (!(await Reservation.lockById(reservationId, { tx }))) {
    throw applicationError('NOT_FOUND', 'Reservation not found');
  }
  return requireReservation(reservationId, { tx });
}

async function assertStockAvailable({ product, eventId, quantity, optionOfDelivery }, context) {
  if (optionOfDelivery === 'event') {
    const eventStock = await ReservationStock.findEventStock(
      { eventId, productId: product.productId },
      context
    );
    if (!eventStock) {
      throw applicationError('NOT_FOUND', 'Product is not available for this event');
    }
    if (eventStock.stockQuantity < quantity) {
      throw applicationError(
        'VALIDATION',
        `Insufficient event stock. Available: ${eventStock.stockQuantity}`
      );
    }
  } else if ((product.unassignedStockQuantity ?? 0) < quantity) {
    throw applicationError(
      'VALIDATION',
      `Insufficient unassigned stock. Available: ${product.unassignedStockQuantity ?? 0}`
    );
  }
  if (product.stockQuantity < quantity) {
    throw applicationError('VALIDATION', `Insufficient stock. Available: ${product.stockQuantity}`);
  }
}

async function listReservations({ actor, filters = {} }) {
  const scope = isAdmin(actor) ? {} : { visibleToActorId: actorId(actor) };
  return Reservation.findAll({
    ...filters,
    ...scope,
    limit: Math.min(filters.limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
    offset: filters.offset ?? 0
  });
}

async function getReservationById({ actor, reservationId }) {
  const reservation = await requireReservation(reservationId);
  await assertCanAccess(actor, reservation);
  return reservation;
}

const isBuyerOnly = (actor) => getClientPolicy(actor.client_id)?.isBuyerOnly === true;

// Buyer-only (LINE) sessions spend their order ticket first (design 6.10). The ticket and link
// row locks come before any plain read in the transaction, so the pending count below reads
// after a racing reservation by the same person has committed.
async function spendOrderTicket({ actor, data, tx }) {
  await requireLineRuntime().tickets.consumeWithinTransaction({
    ticketId: data.orderTicketId,
    userId: actorId(actor),
    productId: data.productId,
    tx
  });
  const pending = await Reservation.countPendingForCustomer(actorId(actor), { tx });
  if (pending >= BUYER_ONLY_PENDING_LIMIT) {
    throw applicationError(
      'CONFLICT',
      'You have 5 pending reservations. Cancel one or wait for the seller.'
    );
  }
}

async function createReservation({ actor, data }, context) {
  const buyerOnly = isBuyerOnly(actor);
  if (buyerOnly && !data.orderTicketId) {
    throw applicationError('VALIDATION', 'An order form is required');
  }
  return withTransaction(async (tx) => {
    if (buyerOnly) await spendOrderTicket({ actor, data, tx });
    const product = await ReservationStock.findProductById(data.productId, { tx });
    if (!product) throw applicationError('NOT_FOUND', 'Product not found');
    if (buyerOnly && product.type !== 'market') {
      throw applicationError('VALIDATION', 'Only market products can be reserved from LINE');
    }
    if (product.priceOnRequest) {
      throw applicationError('CONFLICT', "This product's price is on request; contact the seller");
    }
    // O2: the creator and the heads of the product's community cannot reserve it.
    if (await isProductCreatorOrHead({ actor, product }, { tx, lock: 'share' })) {
      throw applicationError('VALIDATION', 'Cannot reserve your own product');
    }
    const usesListedPrice =
      product.type === 'market' || getClientPolicy(actor.client_id)?.usesListedPrice === true;
    // Buyer-only sessions reserve market products only, so they always get this check too.
    if (usesListedPrice && Number(product.price) !== Number(data.reservedUnitPrice)) {
      throw applicationError(
        'CONFLICT',
        'The product price changed. Reload the product before reserving.'
      );
    }
    const eventId = data.optionOfDelivery === 'event' ? data.eventId : null;
    await assertStockAvailable(
      {
        product,
        eventId,
        quantity: data.quantity,
        optionOfDelivery: data.optionOfDelivery
      },
      { tx }
    );
    const reservationId = await Reservation.insert(
      {
        ...data,
        ...(usesListedPrice && { reservedUnitPrice: product.price }),
        customerId: actorId(actor),
        eventId,
        status: STATUS.PENDING
      },
      { tx }
    );
    return requireReservation(reservationId, { tx });
  }, context);
}

async function confirmWithinTransaction({ actor, reservation, tx }) {
  await assertSellerSide(actor, reservation, { tx, lock: 'share' });
  if (reservation.status !== STATUS.PENDING) {
    throw applicationError('CONFLICT', 'Only pending reservations can be confirmed');
  }
  const isEvent = reservation.optionOfDelivery === 'event' && reservation.eventId !== null;
  if (isEvent) {
    const didDecrementEvent = await ReservationStock.decrementEventStock(
      {
        eventId: reservation.eventId,
        productId: reservation.productId,
        quantity: reservation.quantity
      },
      { tx }
    );
    if (!didDecrementEvent)
      throw applicationError('CONFLICT', 'Insufficient event stock available');
  }
  const didDecrementProduct = await ReservationStock.decrementProductStock(
    {
      productId: reservation.productId,
      quantity: reservation.quantity,
      isEvent
    },
    { tx }
  );
  if (!didDecrementProduct) throw applicationError('CONFLICT', 'Insufficient stock available');
  if (!(await Reservation.transitionPending(reservation.reservationId, STATUS.CONFIRMED, { tx }))) {
    throw applicationError('CONFLICT', 'Only pending reservations can be confirmed');
  }
}

async function cancelWithinTransaction({ actor, reservation, tx }) {
  // A buyer-only (LINE) session cancels only its own reservations, never as a seller.
  if (isBuyerOnly(actor) && reservation.customerId !== actorId(actor)) {
    throw applicationError('FORBIDDEN', 'Access denied');
  }
  await assertCanAccess(actor, reservation, { tx, lock: 'share' });
  if (reservation.status !== STATUS.PENDING) {
    throw applicationError('CONFLICT', 'Only pending reservations can be cancelled');
  }
  if (!(await Reservation.transitionPending(reservation.reservationId, STATUS.CANCELLED, { tx }))) {
    throw applicationError('CONFLICT', 'Only pending reservations can be cancelled');
  }
}

async function confirmReservation({ actor, reservationId }, context) {
  return withTransaction(async (tx) => {
    const reservation = await requireLockedReservation(reservationId, tx);
    await confirmWithinTransaction({ actor, reservation, tx });
    return requireReservation(reservationId, { tx });
  }, context);
}

async function cancelReservation({ actor, reservationId }, context) {
  return withTransaction(async (tx) => {
    const reservation = await requireLockedReservation(reservationId, tx);
    await cancelWithinTransaction({ actor, reservation, tx });
    return requireReservation(reservationId, { tx });
  }, context);
}

async function updateReservationStatus({ actor, reservationId, status }, context) {
  if (status === STATUS.CONFIRMED) return confirmReservation({ actor, reservationId }, context);
  if (status === STATUS.CANCELLED) return cancelReservation({ actor, reservationId }, context);
  const reservation = await requireReservation(reservationId);
  await assertSellerSide(actor, reservation);
  if (reservation.status !== STATUS.PENDING) {
    throw applicationError('CONFLICT', 'Reservation cannot return to pending');
  }
  return reservation;
}

async function updateReservation({ actor, reservationId, updates }, context) {
  return withTransaction(async (tx) => {
    let reservation = await requireLockedReservation(reservationId, tx);
    await assertCanAccess(actor, reservation, { tx, lock: 'share' });
    const { status, ...fieldUpdates } = updates;
    if (fieldUpdates.quantity !== undefined && reservation.status !== STATUS.PENDING) {
      throw applicationError('CONFLICT', 'Only pending reservation quantity can be updated');
    }
    if (fieldUpdates.quantity !== undefined) {
      const product = await ReservationStock.findProductById(reservation.productId, { tx });
      if (!product) throw applicationError('NOT_FOUND', 'Product not found');
      await assertStockAvailable(
        {
          product,
          eventId: reservation.eventId,
          quantity: fieldUpdates.quantity,
          optionOfDelivery: reservation.optionOfDelivery
        },
        { tx }
      );
    }
    if (
      fieldUpdates.optionOfDelivery !== undefined &&
      fieldUpdates.optionOfDelivery !== reservation.optionOfDelivery
    ) {
      throw applicationError(
        'VALIDATION',
        'Delivery option cannot be changed after reservation creation'
      );
    }
    if (Object.keys(fieldUpdates).length > 0) {
      await Reservation.updateFields(reservationId, fieldUpdates, { tx });
      reservation = await requireReservation(reservationId, { tx });
    }
    if (status === STATUS.CONFIRMED) {
      await confirmWithinTransaction({ actor, reservation, tx });
    } else if (status === STATUS.CANCELLED) {
      await cancelWithinTransaction({ actor, reservation, tx });
    } else if (status === STATUS.PENDING && reservation.status !== STATUS.PENDING) {
      throw applicationError('CONFLICT', 'Reservation cannot return to pending');
    }
    return requireReservation(reservationId, { tx });
  }, context);
}

async function deleteReservation({ actor, reservationId }, context) {
  return withTransaction(async (tx) => {
    const reservation = await requireLockedReservation(reservationId, tx);
    await assertCanAccess(actor, reservation, { tx, lock: 'share' });
    return Reservation.deleteById(reservationId, { tx });
  }, context);
}

async function getMyReservations({ actor, status }) {
  return Reservation.findAll({ customerId: actorId(actor), status, limit: DEFAULT_PAGE_SIZE });
}

function pageOptions({ limit, offset }) {
  return { limit: Math.min(limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE), offset: offset ?? 0 };
}

async function getMyProductReservations({ actor, status, limit, offset }) {
  return Reservation.findAll({
    managedBy: actorId(actor),
    status,
    ...pageOptions({ limit, offset })
  });
}

async function getReservationStats({ actor }) {
  return Reservation.getManagedStats({ userId: actorId(actor) });
}

async function getProductReservations({ actor, productId }) {
  const product = await ReservationStock.findProductById(productId);
  if (!product) throw applicationError('NOT_FOUND', 'Product not found');
  if (!(await canManageProduct({ actor, product }))) {
    throw applicationError(
      'FORBIDDEN',
      'Access denied. You can only view reservations for your own products.'
    );
  }
  const reservations = await Reservation.findAll({ productId, limit: DEFAULT_PAGE_SIZE });
  return { product, reservations };
}

async function getEventReservations({ actor, eventId, status, limit, offset }) {
  const event = await Event.findById(eventId);
  if (!event) throw applicationError('NOT_FOUND', 'Event not found');
  await assertCanManageEvent({ actor, event });
  const headCommunityIds = await listHeadCommunityIds({ actor });
  const reservations = await Reservation.findAll({
    eventId,
    status,
    ...pageOptions({ limit, offset })
  });
  return reservations.map((reservation) =>
    isProductManager({ actor, product: reservation.product, headCommunityIds })
      ? reservation
      : withoutBuyerDetails(reservation)
  );
}

module.exports = {
  listReservations,
  getReservationById,
  createReservation,
  updateReservation,
  deleteReservation,
  getMyReservations,
  getMyProductReservations,
  confirmReservation,
  cancelReservation,
  updateReservationStatus,
  getReservationStats,
  getProductReservations,
  getEventReservations
};
