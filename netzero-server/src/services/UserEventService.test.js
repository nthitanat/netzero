jest.mock('../models/UserEvent', () => ({
  insert: jest.fn(),
  remove: jest.fn(),
  hasAssociation: jest.fn(),
  listEventsByUserId: jest.fn(),
  listUsersByEventId: jest.fn()
}));
jest.mock('../models/Event', () => ({ findById: jest.fn() }));
jest.mock('./CommunityAccessService', () => ({ assertCanManageEvent: jest.fn() }));

const UserEvent = require('../models/UserEvent');
const Event = require('../models/Event');
const Access = require('./CommunityAccessService');
const Service = require('./UserEventService');

beforeEach(() => {
  jest.clearAllMocks();
  Event.findById.mockResolvedValue({ eventId: 2 });
  UserEvent.insert.mockResolvedValue(4);
});

test('user cannot join another account to an event', async () => {
  await expect(
    Service.joinEvent({
      actor: { userId: 7, role: 'user' },
      userId: 8,
      eventId: 2
    })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(UserEvent.insert).not.toHaveBeenCalled();
});

test('user joins as the authenticated actor', async () => {
  const membershipId = await Service.joinEvent({
    actor: { userId: 7, role: 'user' },
    userId: 7,
    eventId: 2
  });
  expect(membershipId).toBe(4);
  expect(UserEvent.insert).toHaveBeenCalledWith({ userId: 7, eventId: 2 });
});

test('user cannot remove another account from an event', async () => {
  await expect(
    Service.leaveEvent({
      actor: { userId: 7, role: 'user' },
      userId: 8,
      eventId: 2
    })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(UserEvent.remove).not.toHaveBeenCalled();
});

test('participants are visible to heads of the event community', async () => {
  const event = { eventId: 2, organizerId: 9, communityId: 3 };
  const actor = { userId: 4, role: 'seller' };
  Event.findById.mockResolvedValue(event);
  Access.assertCanManageEvent.mockResolvedValue();
  UserEvent.listUsersByEventId.mockResolvedValue([{ userId: 5 }]);
  await expect(Service.getEventUsers({ actor, eventId: 2 })).resolves.toEqual([{ userId: 5 }]);
  expect(Access.assertCanManageEvent).toHaveBeenCalledWith({ actor, event });
});

test('participants stay hidden from people who cannot manage the event', async () => {
  Event.findById.mockResolvedValue({ eventId: 2, organizerId: 9, communityId: 3 });
  Access.assertCanManageEvent.mockRejectedValue(
    Object.assign(new Error('denied'), { code: 'FORBIDDEN' })
  );
  await expect(
    Service.getEventUsers({ actor: { userId: 2, role: 'user' }, eventId: 2 })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(UserEvent.listUsersByEventId).not.toHaveBeenCalled();
});

test('participants of an unknown event are not found', async () => {
  Event.findById.mockResolvedValue(null);
  await expect(
    Service.getEventUsers({ actor: { userId: 2, role: 'admin' }, eventId: 99 })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
});
