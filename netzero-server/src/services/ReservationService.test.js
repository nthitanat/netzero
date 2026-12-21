jest.mock('../models/ProductReservation', () => ({
  findById: jest.fn(),
  findAll: jest.fn(),
  insert: jest.fn(),
  lockById: jest.fn(),
  updateFields: jest.fn(),
  transitionPending: jest.fn(),
  deleteById: jest.fn(),
  getManagedStats: jest.fn(),
  countPendingForCustomer: jest.fn()
}));
jest.mock('../models/ReservationStock', () => ({
  findProductById: jest.fn(),
  findEventStock: jest.fn(),
  decrementProductStock: jest.fn(),
  decrementEventStock: jest.fn()
}));
jest.mock('../config/database', () => ({ withTransaction: jest.fn() }));
jest.mock('../models/Event', () => ({ findById: jest.fn() }));
jest.mock('../config/lineRuntime', () => ({ requireLineRuntime: jest.fn() }));
jest.mock('../models/Community', () => ({ lockForShare: jest.fn() }));
jest.mock('../models/CommunityMember', () => ({
  findRole: jest.fn(),
  listHeadCommunityIds: jest.fn()
}));

const Reservation = require('../models/ProductReservation');
const ReservationStock = require('../models/ReservationStock');
const { withTransaction } = require('../config/database');
const Event = require('../models/Event');
const CommunityMember = require('../models/CommunityMember');
const { requireLineRuntime } = require('../config/lineRuntime');
const { applicationError } = require('../errors/applicationError');
const Service = require('./ReservationService');

const tx = { execute: jest.fn() };
const seller = { userId: 7, role: 'user' };
const customer = { userId: 9, role: 'user' };
const pendingReservation = {
  reservationId: 4,
  customerId: 9,
  productId: 2,
  eventId: 3,
  optionOfDelivery: 'event',
  quantity: 2,
  status: 'pending',
  product: { ownerId: 7 }
};

beforeEach(() => {
  jest.clearAllMocks();
  withTransaction.mockImplementation((operation) => operation(tx));
  Reservation.lockById.mockResolvedValue(true);
  Reservation.findById.mockResolvedValue(pendingReservation);
  Reservation.transitionPending.mockResolvedValue(true);
  ReservationStock.decrementEventStock.mockResolvedValue(true);
  ReservationStock.decrementProductStock.mockResolvedValue(true);
  CommunityMember.findRole.mockResolvedValue(null);
  CommunityMember.listHeadCommunityIds.mockResolvedValue([]);
});

test('confirmation uses one transaction context for stock and status', async () => {
  await Service.confirmReservation({ actor: seller, reservationId: 4 });
  expect(Reservation.lockById).toHaveBeenCalledWith(4, { tx });
  expect(Reservation.findById).toHaveBeenCalledWith(4, { tx });
  expect(ReservationStock.decrementEventStock).toHaveBeenCalledWith(
    { eventId: 3, productId: 2, quantity: 2 },
    { tx }
  );
  expect(ReservationStock.decrementProductStock).toHaveBeenCalledWith(
    { productId: 2, quantity: 2, isEvent: true },
    { tx }
  );
  expect(Reservation.transitionPending).toHaveBeenCalledWith(4, 'confirmed', { tx });
});

test('stock failure prevents confirmation status change', async () => {
  ReservationStock.decrementEventStock.mockResolvedValue(false);
  await expect(
    Service.confirmReservation({ actor: seller, reservationId: 4 })
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(ReservationStock.decrementProductStock).not.toHaveBeenCalled();
  expect(Reservation.transitionPending).not.toHaveBeenCalled();
});

test('a customer cannot confirm a reservation', async () => {
  await expect(
    Service.confirmReservation({ actor: customer, reservationId: 4 })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(ReservationStock.decrementEventStock).not.toHaveBeenCalled();
});

test('status endpoint delegates confirmation to the stock workflow', async () => {
  await Service.updateReservationStatus({ actor: seller, reservationId: 4, status: 'confirmed' });
  expect(ReservationStock.decrementProductStock).toHaveBeenCalledTimes(1);
  expect(Reservation.transitionPending).toHaveBeenCalledWith(4, 'confirmed', { tx });
});

test('non-admin lists are scoped to the actor', async () => {
  Reservation.findAll.mockResolvedValue([]);
  await Service.listReservations({ actor: customer, filters: { ownerId: 7 } });
  expect(Reservation.findAll).toHaveBeenCalledWith(
    expect.objectContaining({
      ownerId: 7,
      visibleToActorId: 9
    })
  );
});

const head = { userId: 4, role: 'user' };
const headOf = (communityId) => {
  CommunityMember.findRole.mockImplementation(async (key) =>
    key.communityId === communityId ? 'head' : null
  );
  CommunityMember.listHeadCommunityIds.mockResolvedValue([communityId]);
};
const communityReservation = {
  ...pendingReservation,
  product: { id: 2, ownerId: 1, communityId: 10 }
};

test('a head confirms a reservation of a community product', async () => {
  headOf(10);
  Reservation.findById.mockResolvedValue(communityReservation);
  await Service.confirmReservation({ actor: head, reservationId: 4 });
  expect(Reservation.transitionPending).toHaveBeenCalledWith(4, 'confirmed', { tx });
  expect(CommunityMember.findRole).toHaveBeenCalledWith(
    { communityId: 10, userId: 4 },
    { tx, lock: 'share' }
  );
});

test('a head of another community cannot see it', async () => {
  headOf(20);
  Reservation.findById.mockResolvedValue(communityReservation);
  await expect(Service.getReservationById({ actor: head, reservationId: 4 })).rejects.toMatchObject(
    { code: 'FORBIDDEN' }
  );
});

const communityProduct = {
  productId: 2,
  ownerId: 1,
  communityId: 10,
  type: 'market',
  price: '15.00',
  stockQuantity: 5,
  unassignedStockQuantity: 5
};
const reservationInput = {
  productId: 2,
  quantity: 1,
  reservedUnitPrice: 15,
  optionOfDelivery: 'delivery'
};

test('a head cannot reserve a community product', async () => {
  headOf(10);
  ReservationStock.findProductById.mockResolvedValue(communityProduct);
  await expect(
    Service.createReservation({ actor: head, data: reservationInput })
  ).rejects.toMatchObject({ code: 'VALIDATION', message: 'Cannot reserve your own product' });
  expect(Reservation.insert).not.toHaveBeenCalled();
});

test('refuses to reserve a price-on-request product', async () => {
  ReservationStock.findProductById.mockResolvedValue({
    ...communityProduct,
    ownerId: 1,
    communityId: null,
    price: '0.00',
    priceOnRequest: true
  });
  await expect(
    Service.createReservation({ actor: customer, data: reservationInput })
  ).rejects.toMatchObject({
    code: 'CONFLICT',
    message: "This product's price is on request; contact the seller"
  });
  expect(Reservation.insert).not.toHaveBeenCalled();
});

test('event delivery is refused too', async () => {
  ReservationStock.findProductById.mockResolvedValue({
    ...communityProduct,
    ownerId: 1,
    communityId: null,
    price: '0.00',
    priceOnRequest: true
  });
  await expect(
    Service.createReservation({
      actor: customer,
      data: { ...reservationInput, optionOfDelivery: 'event', eventId: 3 }
    })
  ).rejects.toMatchObject({
    code: 'CONFLICT',
    message: "This product's price is on request; contact the seller"
  });
  expect(ReservationStock.findEventStock).not.toHaveBeenCalled();
  expect(Reservation.insert).not.toHaveBeenCalled();
});

test('an admin can still reserve', async () => {
  ReservationStock.findProductById.mockResolvedValue(communityProduct);
  Reservation.insert.mockResolvedValue(12);
  await Service.createReservation({ actor: { userId: 3, role: 'admin' }, data: reservationInput });
  expect(Reservation.insert).toHaveBeenCalledWith(
    expect.objectContaining({ customerId: 3, status: 'pending' }),
    { tx }
  );
});

test('event reservations hide buyer details for products the viewer does not manage', async () => {
  const eventHead = { userId: 5, role: 'user' };
  headOf(20);
  Event.findById.mockResolvedValue({ eventId: 41, organizerId: 3, communityId: 20 });
  const buyer = { firstName: 'Buyer', lastName: 'One', email: 'b@example.test', phone: '0800' };
  const managed = {
    reservationId: 1,
    customerId: 2,
    quantity: 2,
    status: 'pending',
    optionOfDelivery: 'event',
    reservedUnitPrice: '95.00',
    shippingAddress: 'Somewhere',
    note: 'n',
    userNote: 'u',
    sellerNote: 's',
    pickupDate: '2030-04-01',
    customer: buyer,
    owner: { firstName: 'O' },
    product: { id: 40, ownerId: 1, communityId: 20 }
  };
  const unmanaged = {
    ...managed,
    reservationId: 2,
    product: { id: 50, ownerId: 1, communityId: 10 }
  };
  Reservation.findAll.mockResolvedValue([managed, unmanaged]);
  const result = await Service.getEventReservations({ actor: eventHead, eventId: 41 });
  expect(Reservation.findAll).toHaveBeenCalledWith({
    eventId: 41,
    status: undefined,
    limit: 50,
    offset: 0
  });
  expect(result[0]).toEqual(managed);
  expect(result[1]).toEqual({
    ...unmanaged,
    customerId: null,
    customer: null,
    owner: null,
    shippingAddress: null,
    note: null,
    userNote: null,
    sellerNote: null,
    pickupDate: null,
    reservedUnitPrice: null
  });
});

test('event reservations require event management and an existing event', async () => {
  Event.findById.mockResolvedValue({ eventId: 41, organizerId: 3, communityId: 20 });
  await expect(
    Service.getEventReservations({ actor: customer, eventId: 41 })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  Event.findById.mockResolvedValue(null);
  await expect(
    Service.getEventReservations({ actor: customer, eventId: 99 })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(Reservation.findAll).not.toHaveBeenCalled();
});

test('my-products and stats include community products', async () => {
  Reservation.findAll.mockResolvedValue([]);
  Reservation.getManagedStats.mockResolvedValue({ totalReservations: 0 });
  await Service.getMyProductReservations({ actor: head, status: 'pending' });
  expect(Reservation.findAll).toHaveBeenCalledWith({
    managedBy: 4,
    status: 'pending',
    limit: 50,
    offset: 0
  });
  await Service.getMyProductReservations({ actor: head, limit: 20, offset: 20 });
  expect(Reservation.findAll).toHaveBeenLastCalledWith({
    managedBy: 4,
    status: undefined,
    limit: 20,
    offset: 20
  });
  await Service.getReservationStats({ actor: head });
  expect(Reservation.getManagedStats).toHaveBeenCalledWith({ userId: 4 });
});

test('event reservations page with a bounded limit and an offset', async () => {
  headOf(20);
  Event.findById.mockResolvedValue({ eventId: 41, organizerId: 3, communityId: 20 });
  Reservation.findAll.mockResolvedValue([]);
  await Service.getEventReservations({
    actor: { userId: 5, role: 'user' },
    eventId: 41,
    status: 'pending',
    limit: 500,
    offset: 40
  });
  expect(Reservation.findAll).toHaveBeenCalledWith({
    eventId: 41,
    status: 'pending',
    limit: 100,
    offset: 40
  });
});

describe('listed-price clients', () => {
  const sellerProduct = (type, price = '15.00') => ({
    productId: 2,
    ownerId: 1,
    communityId: null,
    type,
    price,
    stockQuantity: 5,
    unassignedStockQuantity: 5
  });
  const tickets = { consumeWithinTransaction: jest.fn() };
  beforeEach(() => {
    requireLineRuntime.mockReturnValue({ tickets });
    tickets.consumeWithinTransaction.mockResolvedValue(undefined);
    Reservation.countPendingForCustomer.mockResolvedValue(0);
    Reservation.insert.mockResolvedValue(12);
  });

  test('a Glocal session gets the listed price on a non-market product', async () => {
    ReservationStock.findProductById.mockResolvedValue(sellerProduct('willing'));
    await Service.createReservation({
      actor: { ...customer, client_id: 'glocal-netzero-session' },
      data: { ...reservationInput, reservedUnitPrice: 15 }
    });
    expect(Reservation.insert).toHaveBeenCalledWith(
      expect.objectContaining({ reservedUnitPrice: '15.00' }),
      { tx }
    );
    expect(requireLineRuntime).not.toHaveBeenCalled();
  });

  test('a Glocal session sending another price is told to reload', async () => {
    ReservationStock.findProductById.mockResolvedValue(sellerProduct('willing'));
    await expect(
      Service.createReservation({
        actor: { ...customer, client_id: 'glocal-netzero-session' },
        data: { ...reservationInput, reservedUnitPrice: 99 }
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(Reservation.insert).not.toHaveBeenCalled();
  });

  test('a LINE session gets the listed price', async () => {
    ReservationStock.findProductById.mockResolvedValue(sellerProduct('market'));
    await Service.createReservation({
      actor: { ...customer, client_id: 'netzero-line-liff' },
      data: { ...reservationInput, reservedUnitPrice: 15, orderTicketId: 'T'.repeat(43) }
    });
    expect(Reservation.insert).toHaveBeenCalledWith(
      expect.objectContaining({ reservedUnitPrice: '15.00' }),
      { tx }
    );
  });

  test('a website session on a non-market product keeps the sent price', async () => {
    ReservationStock.findProductById.mockResolvedValue(sellerProduct('willing'));
    await Service.createReservation({
      actor: { ...customer, client_id: 'netzero-public' },
      data: { ...reservationInput, reservedUnitPrice: 12 }
    });
    expect(Reservation.insert).toHaveBeenCalledWith(
      expect.objectContaining({ reservedUnitPrice: 12, customerId: 9 }),
      { tx }
    );
    expect(requireLineRuntime).not.toHaveBeenCalled();
    expect(Reservation.countPendingForCustomer).not.toHaveBeenCalled();
  });
});

describe('LINE (buyer-only) reservations', () => {
  const lineCustomer = { ...customer, client_id: 'netzero-line-liff' };
  const TICKET = 'T'.repeat(43);
  const marketProduct = {
    productId: 2,
    ownerId: 1,
    communityId: null,
    type: 'market',
    price: '15.00',
    stockQuantity: 5,
    unassignedStockQuantity: 5
  };
  const lineInput = { ...reservationInput, orderTicketId: TICKET };
  const events = [];
  const tickets = { consumeWithinTransaction: jest.fn() };
  beforeEach(() => {
    events.length = 0;
    requireLineRuntime.mockReturnValue({ tickets });
    tickets.consumeWithinTransaction.mockImplementation(async () => events.push('consume'));
    Reservation.countPendingForCustomer.mockImplementation(async () => {
      events.push('count');
      return 4;
    });
    ReservationStock.findProductById.mockImplementation(async () => {
      events.push('product');
      return marketProduct;
    });
    Reservation.insert.mockImplementation(async () => {
      events.push('insert');
      return 12;
    });
  });

  test('consumes the ticket and counts pending reservations in the same transaction', async () => {
    await Service.createReservation({ actor: lineCustomer, data: lineInput });
    expect(tickets.consumeWithinTransaction).toHaveBeenCalledWith({
      ticketId: TICKET,
      userId: 9,
      productId: 2,
      tx
    });
    expect(Reservation.countPendingForCustomer).toHaveBeenCalledWith(9, { tx });
    // The ticket and link locks come first, so the count reads after any racing commit.
    expect(events).toEqual(['consume', 'count', 'product', 'insert']);
    expect(withTransaction).toHaveBeenCalledTimes(1);
  });

  test('LINE reservation with a stale price gets the price-changed conflict and reserves nothing', async () => {
    await expect(
      Service.createReservation({
        actor: lineCustomer,
        data: { ...lineInput, reservedUnitPrice: 1 }
      })
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'The product price changed. Reload the product before reserving.'
    });
    expect(Reservation.insert).not.toHaveBeenCalled();
  });

  test('a LINE reservation at the listed price stores the listed value', async () => {
    await Service.createReservation({
      actor: lineCustomer,
      data: { ...lineInput, reservedUnitPrice: 15 }
    });
    expect(Reservation.insert).toHaveBeenCalledWith(
      expect.objectContaining({ reservedUnitPrice: '15.00', customerId: 9 }),
      { tx }
    );
  });

  test.each(['willing', 'barter'])('a %s product is refused for LINE', async (type) => {
    ReservationStock.findProductById.mockResolvedValue({ ...marketProduct, type });
    await expect(
      Service.createReservation({ actor: lineCustomer, data: lineInput })
    ).rejects.toMatchObject({
      code: 'VALIDATION',
      message: 'Only market products can be reserved from LINE'
    });
    expect(Reservation.insert).not.toHaveBeenCalled();
  });

  test('a price-on-request market product is refused for LINE with the price conflict', async () => {
    ReservationStock.findProductById.mockResolvedValue({
      ...marketProduct,
      price: '0.00',
      priceOnRequest: true
    });
    await expect(
      Service.createReservation({ actor: lineCustomer, data: lineInput })
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: "This product's price is on request; contact the seller"
    });
    expect(Reservation.insert).not.toHaveBeenCalled();
  });

  test('a price-on-request willing product is refused as non-market first for LINE', async () => {
    ReservationStock.findProductById.mockResolvedValue({
      ...marketProduct,
      type: 'willing',
      price: '0.00',
      priceOnRequest: true
    });
    await expect(
      Service.createReservation({ actor: lineCustomer, data: lineInput })
    ).rejects.toMatchObject({
      code: 'VALIDATION',
      message: 'Only market products can be reserved from LINE'
    });
  });

  test('a missing order form is a request error and touches nothing', async () => {
    await expect(
      Service.createReservation({ actor: lineCustomer, data: reservationInput })
    ).rejects.toMatchObject({ code: 'VALIDATION', message: 'An order form is required' });
    expect(withTransaction).not.toHaveBeenCalled();
    expect(tickets.consumeWithinTransaction).not.toHaveBeenCalled();
  });

  test('a refused ticket reserves nothing', async () => {
    tickets.consumeWithinTransaction.mockRejectedValue(
      applicationError('ORDER_TICKET_EXPIRED', 'This order form has expired. Ask the bot again.')
    );
    await expect(
      Service.createReservation({ actor: lineCustomer, data: lineInput })
    ).rejects.toMatchObject({ code: 'ORDER_TICKET_EXPIRED' });
    expect(Reservation.insert).not.toHaveBeenCalled();
  });

  test('a sixth pending reservation is refused', async () => {
    Reservation.countPendingForCustomer.mockResolvedValue(5);
    await expect(
      Service.createReservation({ actor: lineCustomer, data: lineInput })
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'You have 5 pending reservations. Cancel one or wait for the seller.'
    });
    expect(Reservation.insert).not.toHaveBeenCalled();
  });

  test('the feature being off refuses LINE reservations', async () => {
    requireLineRuntime.mockImplementation(() => {
      throw applicationError('AUTH_NOT_READY', 'The LINE assistant is not available');
    });
    await expect(
      Service.createReservation({ actor: lineCustomer, data: lineInput })
    ).rejects.toMatchObject({ code: 'AUTH_NOT_READY' });
    expect(Reservation.insert).not.toHaveBeenCalled();
  });

  test("a LINE session cannot cancel a buyer's reservation on the seller's own product", async () => {
    Reservation.findById.mockResolvedValue(pendingReservation);
    await expect(
      Service.cancelReservation({
        actor: { ...seller, client_id: 'netzero-line-liff' },
        reservationId: 4
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(Reservation.transitionPending).not.toHaveBeenCalled();
    // The same seller on the website still can.
    await Service.cancelReservation({
      actor: { ...seller, client_id: 'netzero-public' },
      reservationId: 4
    });
    expect(Reservation.transitionPending).toHaveBeenCalledWith(4, 'cancelled', { tx });
  });

  test('a LINE session cancels its own reservation', async () => {
    Reservation.findById.mockResolvedValue(pendingReservation);
    await Service.cancelReservation({ actor: lineCustomer, reservationId: 4 });
    expect(Reservation.transitionPending).toHaveBeenCalledWith(4, 'cancelled', { tx });
  });
});
