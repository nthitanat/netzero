jest.mock('../models/Event', () => ({
  findAll: jest.fn(),
  findById: jest.fn(),
  findByCategory: jest.fn(),
  findByName: jest.fn(),
  findRecommended: jest.fn(),
  insert: jest.fn(),
  updateByIdOwned: jest.fn(),
  cancelByIdOwned: jest.fn(),
  deleteByIdOwned: jest.fn()
}));
jest.mock('../models/EventImage', () => ({ findForEvents: jest.fn(), findOne: jest.fn() }));
jest.mock('../models/UserEvent', () => ({
  insert: jest.fn(),
  hasAssociation: jest.fn()
}));
jest.mock('../adapters/eventImageStorage', () => ({ findEventImage: jest.fn() }));
jest.mock('../config/database', () => ({ withTransaction: jest.fn() }));

const Event = require('../models/Event');
const EventImage = require('../models/EventImage');
const UserEvent = require('../models/UserEvent');
const { withTransaction } = require('../config/database');
const Service = require('./EventService');

const tx = { execute: jest.fn() };
const actor = { userId: 7, role: 'user' };

beforeEach(() => {
  jest.clearAllMocks();
  withTransaction.mockImplementation((operation) => operation(tx));
  Event.insert.mockResolvedValue(11);
  Event.findById.mockResolvedValue({ eventId: 11, title: 'Event' });
  UserEvent.hasAssociation.mockResolvedValue(true);
  Event.updateByIdOwned.mockResolvedValue(true);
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
  expect(Event.updateByIdOwned).not.toHaveBeenCalled();
});

test('joining does not give a participant permission to manage the event', async () => {
  Event.findById.mockResolvedValue({ eventId: 11, organizerId: 9 });
  UserEvent.hasAssociation.mockResolvedValue(true);
  await expect(
    Service.updateEvent({ actor, eventId: 11, updates: { title: 'Changed' } })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(Event.updateByIdOwned).not.toHaveBeenCalled();
});
