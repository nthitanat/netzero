jest.mock('../models/Event', () => ({
  findAll: jest.fn(),
  findById: jest.fn(),
  findByCategory: jest.fn(),
  findByName: jest.fn(),
  findRecommended: jest.fn(),
  insert: jest.fn(),
  lockById: jest.fn(),
  findManaged: jest.fn(),
  hasOutstandingStockOrReservations: jest.fn(),
  updateById: jest.fn(),
  cancelById: jest.fn(),
  deleteById: jest.fn()
}));
jest.mock('../models/EventImage', () => ({ findForEvents: jest.fn(), findOne: jest.fn() }));
jest.mock('../models/UserEvent', () => ({
  insert: jest.fn(),
  hasAssociation: jest.fn()
}));
jest.mock('../adapters/eventImageStorage', () => ({ findEventImage: jest.fn() }));
jest.mock('../config/database', () => ({ withTransaction: jest.fn() }));
jest.mock('./CommunityAccessService', () => {
  const actual = jest.requireActual('./CommunityAccessService');
  return {
    ...actual,
    assertCanManageEvent: jest.fn(actual.assertCanManageEvent),
    assertCanUseCommunity: jest.fn()
  };
});

const Event = require('../models/Event');
const EventImage = require('../models/EventImage');
const UserEvent = require('../models/UserEvent');
const { withTransaction } = require('../config/database');
const config = require('../config/env');
const Access = require('./CommunityAccessService');
const Service = require('./EventService');

const tx = { execute: jest.fn() };
const actor = { userId: 7, role: 'user' };

beforeEach(() => {
  jest.clearAllMocks();
  withTransaction.mockImplementation((operation) => operation(tx));
  Event.insert.mockResolvedValue(11);
  Event.findById.mockResolvedValue({ eventId: 11, title: 'Event' });
  UserEvent.hasAssociation.mockResolvedValue(true);
  Event.lockById.mockResolvedValue(true);
  Event.updateById.mockResolvedValue(true);
  Event.cancelById.mockResolvedValue(true);
  Event.deleteById.mockResolvedValue(true);
  Event.hasOutstandingStockOrReservations.mockResolvedValue(false);
  Access.assertCanUseCommunity.mockResolvedValue({ communityId: 4, status: 'active' });
  config.events.communityRequired = false;
  EventImage.findForEvents.mockResolvedValue([]);
});

test('event list fetches image metadata in one batch', async () => {
  Event.findAll.mockResolvedValue([{ eventId: 11 }, { eventId: 12 }]);
  EventImage.findForEvents.mockResolvedValue([{ eventId: 12, role: 'poster' }]);
  const events = await Service.listEvents({ page: {} });
  expect(EventImage.findForEvents).toHaveBeenCalledTimes(1);
  expect(EventImage.findForEvents).toHaveBeenCalledWith([11, 12]);
  expect(events.map((item) => item.images.length)).toEqual([0, 1]);
});

test('event creation and creator association share the transaction', async () => {
  const eventDate = new Date(Date.now() + 86400000);
  await Service.createEvent({ actor, data: { title: 'Event', eventDate } });
  expect(Event.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      title: 'Event',
      status: 'active'
    }),
    { tx }
  );
  expect(UserEvent.insert).toHaveBeenCalledWith({ userId: 7, eventId: 11 }, { tx });
});

test('past event date is rejected before insertion', async () => {
  await expect(
    Service.createEvent({
      actor,
      data: { title: 'Past', eventDate: new Date(0) }
    })
  ).rejects.toMatchObject({ code: 'VALIDATION' });
  expect(Event.insert).not.toHaveBeenCalled();
});

test('update requires stored event association', async () => {
  UserEvent.hasAssociation.mockResolvedValue(false);
  await expect(
    Service.updateEvent({
      actor,
      eventId: 11,
      updates: { title: 'New title' }
    })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(Event.updateById).not.toHaveBeenCalled();
});

test('joining does not give a participant permission to manage the event', async () => {
  Event.findById.mockResolvedValue({ eventId: 11, organizerId: 9 });
  UserEvent.hasAssociation.mockResolvedValue(true);
  await expect(
    Service.updateEvent({ actor, eventId: 11, updates: { title: 'Changed' } })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(Event.updateById).not.toHaveBeenCalled();
});

const managedEvent = { eventId: 11, title: 'Event', organizerId: 7, communityId: 3 };

test('update locks the event before checking rights and writes with the checked owner and community', async () => {
  Event.findById.mockResolvedValue(managedEvent);
  await Service.updateEvent({ actor, eventId: 11, updates: { title: 'New title' } });
  expect(Event.lockById).toHaveBeenCalledWith(11, { tx });
  expect(Access.assertCanManageEvent).toHaveBeenCalledWith(
    { actor, event: managedEvent },
    { tx, lock: 'share' }
  );
  expect(Event.lockById.mock.invocationCallOrder[0]).toBeLessThan(
    Access.assertCanManageEvent.mock.invocationCallOrder[0]
  );
  expect(Event.updateById).toHaveBeenCalledWith(
    { eventId: 11, expected: { organizerId: 7, communityId: 3 }, updates: { title: 'New title' } },
    { tx }
  );
});

test('cancel and delete use the same lock-first check', async () => {
  Event.findById.mockResolvedValue(managedEvent);
  await Service.cancelEvent({ actor, eventId: 11 });
  expect(Event.cancelById).toHaveBeenCalledWith(
    { eventId: 11, expected: { organizerId: 7, communityId: 3 } },
    { tx }
  );
  await Service.deleteEvent({ actor, eventId: 11 });
  expect(Event.deleteById).toHaveBeenCalledWith(
    { eventId: 11, expected: { organizerId: 7, communityId: 3 } },
    { tx }
  );
  expect(Event.lockById).toHaveBeenCalledTimes(2);
  expect(Access.assertCanManageEvent).toHaveBeenCalledTimes(2);
});

test('moving an event to another community needs a head of the target', async () => {
  Event.findById.mockResolvedValue(managedEvent);
  await Service.updateEvent({ actor, eventId: 11, updates: { communityId: 4 } });
  expect(Access.assertCanUseCommunity).toHaveBeenCalledWith(
    { actor, communityId: 4, requiredRole: 'head' },
    { tx }
  );
});

test('event creation requires a community when the setting is on', async () => {
  config.events.communityRequired = true;
  const eventDate = new Date(Date.now() + 86400000);
  await expect(
    Service.createEvent({ actor, data: { title: 'Event', eventDate } })
  ).rejects.toMatchObject({ code: 'VALIDATION', message: 'community_id is required' });
  expect(Event.insert).not.toHaveBeenCalled();
  await Service.createEvent({ actor, data: { title: 'Event', eventDate, communityId: 4 } });
  expect(Access.assertCanUseCommunity).toHaveBeenCalledWith(
    { actor, communityId: 4, requiredRole: 'head' },
    { tx }
  );
  expect(Event.insert).toHaveBeenCalledWith(expect.objectContaining({ communityId: 4 }), { tx });
});

test('event creation without a community works while the setting is off', async () => {
  const eventDate = new Date(Date.now() + 86400000);
  await Service.createEvent({ actor, data: { title: 'Event', eventDate } });
  expect(Access.assertCanUseCommunity).not.toHaveBeenCalled();
  expect(Event.insert).toHaveBeenCalled();
});

test('getMyEvents lists the events the caller can manage', async () => {
  Event.findManaged.mockResolvedValue([{ eventId: 11 }]);
  EventImage.findForEvents.mockResolvedValue([]);
  const events = await Service.getMyEvents({ actor, page: {} });
  expect(Event.findManaged).toHaveBeenCalledWith({ userId: 7, limit: 50, offset: 0 });
  expect(events).toEqual([{ eventId: 11, images: [] }]);
});
