jest.mock('../models/ProductReservation', () => ({
  findById: jest.fn(),
  findAll: jest.fn(),
  insert: jest.fn(),
  lockById: jest.fn(),
  updateFields: jest.fn(),
  transitionPending: jest.fn(),
  deleteById: jest.fn(),
  getManagedStats: jest.fn()
}));
jest.mock('../models/ReservationStock', () => ({
  findProductById: jest.fn(),
  findEventStock: jest.fn(),
  decrementProductStock: jest.fn(),
  decrementEventStock: jest.fn()
}));
jest.mock('../config/database', () => ({ withTransaction: jest.fn() }));
jest.mock('../models/Event', () => ({ findById: jest.fn() }));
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
