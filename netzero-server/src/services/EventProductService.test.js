jest.mock('../models/EventProduct', () => ({
  findById: jest.fn(),
  lockById: jest.fn(),
  findByEventAndProduct: jest.fn(),
  findEventById: jest.fn(),
  insert: jest.fn(),
  updateById: jest.fn(),
  deleteById: jest.fn(),
  adjustUnassignedStock: jest.fn(),
  countPendingReservations: jest.fn()
}));
jest.mock('../models/ReservationStock', () => ({ findProductById: jest.fn() }));
jest.mock('../models/Event', () => ({ findById: jest.fn() }));
jest.mock('../models/Community', () => ({ lockForShare: jest.fn() }));
jest.mock('../models/CommunityMember', () => ({
  findRole: jest.fn(),
  listHeadCommunityIds: jest.fn()
}));
jest.mock('../config/database', () => ({ withTransaction: jest.fn() }));

const EventProduct = require('../models/EventProduct');
const ReservationStock = require('../models/ReservationStock');
const Event = require('../models/Event');
const CommunityMember = require('../models/CommunityMember');
const { withTransaction } = require('../config/database');
const Service = require('./EventProductService');

const tx = { execute: jest.fn() };
const actor = { userId: 5, role: 'user' };
const product = { productId: 2, ownerId: 5, unassignedStockQuantity: 4 };
const existing = {
  eventProductId: 8,
  eventId: 3,
  productId: 2,
  eventPrice: '10.00',
  stockQuantity: 2,
  status: 'confirmed'
};

beforeEach(() => {
  jest.clearAllMocks();
  withTransaction.mockImplementation((operation) => operation(tx));
  EventProduct.findEventById.mockResolvedValue({ eventId: 3, title: 'Event' });
  ReservationStock.findProductById.mockResolvedValue(product);
  EventProduct.findByEventAndProduct.mockResolvedValue(null);
  Event.findById.mockResolvedValue({ eventId: 3, organizerId: 5, communityId: null });
  CommunityMember.findRole.mockResolvedValue(null);
  EventProduct.adjustUnassignedStock.mockResolvedValue(true);
  EventProduct.insert.mockResolvedValue(8);
  EventProduct.findById.mockResolvedValue(existing);
  EventProduct.lockById.mockResolvedValue(true);
  EventProduct.countPendingReservations.mockResolvedValue(0);
  EventProduct.deleteById.mockResolvedValue(true);
});

test('creation assigns stock and inserts on the same transaction', async () => {
  await Service.createEventProduct({
    actor,
    data: { eventId: 3, productId: 2, eventPrice: 10, stockQuantity: 2 }
  });
  expect(EventProduct.adjustUnassignedStock).toHaveBeenCalledWith(
    { productId: 2, quantityChange: -2 },
    { tx }
  );
  expect(EventProduct.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      status: 'confirmed',
      stockQuantity: 2
    }),
    { tx }
  );
});

test('failed stock assignment prevents insertion', async () => {
  EventProduct.adjustUnassignedStock.mockResolvedValue(false);
  await expect(
    Service.createEventProduct({
      actor,
      data: { eventId: 3, productId: 2, eventPrice: 10, stockQuantity: 5 }
    })
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(EventProduct.insert).not.toHaveBeenCalled();
});

test('event associate without product ownership cannot change stock', async () => {
  ReservationStock.findProductById.mockResolvedValue({ ...product, ownerId: 7 });
  await expect(
    Service.updateEventProduct({
      actor,
      eventProductId: 8,
      updates: { stockQuantity: 3 }
    })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(EventProduct.updateById).not.toHaveBeenCalled();
});

test('deletion restores remaining stock in its transaction', async () => {
  await Service.deleteEventProduct({ actor, eventProductId: 8 });
  expect(EventProduct.lockById).toHaveBeenCalledWith(8, { tx });
  expect(EventProduct.adjustUnassignedStock).toHaveBeenCalledWith(
    { productId: 2, quantityChange: 2 },
    { tx }
  );
  expect(EventProduct.deleteById).toHaveBeenCalledWith(8, { tx });
});

test('event product with pending reservations cannot be deleted', async () => {
  EventProduct.countPendingReservations.mockResolvedValue(1);
  await expect(Service.deleteEventProduct({ actor, eventProductId: 8 })).rejects.toMatchObject({
    code: 'CONFLICT'
  });
  expect(EventProduct.deleteById).not.toHaveBeenCalled();
});

const headOf = (communityId) =>
  CommunityMember.findRole.mockImplementation(async (key) =>
    key.communityId === communityId ? 'head' : null
  );
const head = { userId: 4, role: 'user' };
const communityProduct = { productId: 2, ownerId: 1, communityId: 10, unassignedStockQuantity: 4 };
const otherCommunityEvent = { eventId: 3, organizerId: 9, communityId: 20 };

test("a head adds a community product to another community's event as pending", async () => {
  headOf(10);
  ReservationStock.findProductById.mockResolvedValue(communityProduct);
  Event.findById.mockResolvedValue(otherCommunityEvent);
  await Service.createEventProduct({
    actor: head,
    data: { eventId: 3, productId: 2, eventPrice: 10, stockQuantity: 1 }
  });
  expect(EventProduct.insert).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' }), {
    tx
  });
  expect(CommunityMember.findRole).toHaveBeenCalledWith(
    { communityId: 10, userId: 4 },
    { tx, lock: 'share' }
  );
});

test('a head of the event community confirms it', async () => {
  headOf(20);
  ReservationStock.findProductById.mockResolvedValue(communityProduct);
  Event.findById.mockResolvedValue(otherCommunityEvent);
  EventProduct.findById.mockResolvedValue({ ...existing, status: 'pending' });
  await Service.updateEventProduct({
    actor: head,
    eventProductId: 8,
    updates: { status: 'confirmed' }
  });
  expect(EventProduct.updateById).toHaveBeenCalledWith(
    8,
    expect.objectContaining({ status: 'confirmed' }),
    { tx }
  );
});

test('a head of an unrelated community cannot remove it', async () => {
  headOf(30);
  ReservationStock.findProductById.mockResolvedValue(communityProduct);
  Event.findById.mockResolvedValue(otherCommunityEvent);
  await expect(
    Service.deleteEventProduct({ actor: head, eventProductId: 8 })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(EventProduct.deleteById).not.toHaveBeenCalled();
});

test('an unknown event cannot receive a product', async () => {
  Event.findById.mockResolvedValue(null);
  await expect(
    Service.createEventProduct({ actor, data: { eventId: 99, productId: 2, eventPrice: 10 } })
  ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'Event not found' });
});

test('event rights are read with a shared lock on the event row', async () => {
  await Service.createEventProduct({
    actor,
    data: { eventId: 3, productId: 2, eventPrice: 10, stockQuantity: 0 }
  });
  expect(Event.findById).toHaveBeenCalledWith(3, { tx, lock: 'share' });
  await Service.updateEventProduct({ actor, eventProductId: 8, updates: { eventPrice: 11 } });
  expect(Event.findById).toHaveBeenLastCalledWith(3, { tx, lock: 'share' });
});
