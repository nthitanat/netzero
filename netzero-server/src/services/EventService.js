const config = require('../config/env');
const Event = require('../models/Event');
const EventImage = require('../models/EventImage');
const UserEvent = require('../models/UserEvent');
const imageStorage = require('../adapters/eventImageStorage');
const { withTransaction } = require('../config/database');
const { applicationError } = require('../errors/applicationError');

const DEFAULT_PAGE_SIZE = config.pagination.defaultPageSize;
const MAX_PAGE_SIZE = config.pagination.maxPageSize;
const EVENT_STATUS = Object.freeze({ ACTIVE: 'active' });

function actorId(actor) {
  return actor.userId ?? actor.id;
}

function pageOptions({ limit, offset } = {}) {
  return {
    limit: Math.min(limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
    offset: offset ?? 0
  };
}

async function requireEvent(eventId, context) {
  const event = await Event.findById(eventId, context);
  if (!event) throw applicationError('NOT_FOUND', 'Event not found');
  return event;
}

function assertEventManagement(actor, event) {
  if (actor.role !== 'admin' && event.organizerId !== actorId(actor)) {
    throw applicationError('FORBIDDEN', 'User does not have permission to access this event');
  }
}

async function listEvents({ page }) {
  return attachImages(await Event.findAll(pageOptions(page)));
}

async function getEventById({ eventId }) {
  return attachOne(await requireEvent(eventId));
}

async function attachImages(events, context) {
  if (!events.length) return events;
  const eventIds = events.map((event) => event.eventId);
  const rows = context
    ? await EventImage.findForEvents(eventIds, context)
    : await EventImage.findForEvents(eventIds);
  const byEvent = new Map();
  for (const row of rows) {
    if (!byEvent.has(row.eventId)) byEvent.set(row.eventId, []);
    byEvent.get(row.eventId).push(row);
  }
  return events.map((event) => ({ ...event, images: byEvent.get(event.eventId) || [] }));
}

async function attachOne(event, context) {
  return (await attachImages([event], context))[0];
}

async function listEventsByCategory({ category, page }) {
  return attachImages(await Event.findByCategory(category, pageOptions(page)));
}

async function searchEventsByName({ name, page }) {
  return attachImages(await Event.findByName(name, pageOptions(page)));
}

async function listRecommendedEvents({ page }) {
  return attachImages(await Event.findRecommended(pageOptions(page)));
}

async function createEvent({ actor, data }, context) {
  if (new Date(data.eventDate) <= new Date()) {
    throw applicationError('VALIDATION', 'Event date must be in the future');
  }
  return withTransaction(async (tx) => {
    const createdEventId = await Event.insert(
      {
        ...data,
        organizerId: actorId(actor),
        status: data.status ?? EVENT_STATUS.ACTIVE
      },
      { tx }
    );
    await UserEvent.insert({ userId: actorId(actor), eventId: createdEventId }, { tx });
    return attachOne(await requireEvent(createdEventId, { tx }), { tx });
  }, context);
}

async function updateEvent({ actor, eventId, updates }, context) {
  return withTransaction(async (tx) => {
    const event = await requireEvent(eventId, { tx });
    assertEventManagement(actor, event);
    if (updates.eventDate !== undefined && new Date(updates.eventDate) <= new Date()) {
      throw applicationError('VALIDATION', 'Event date must be in the future');
    }
    const didUpdate = await Event.updateByIdOwned(
      {
        eventId,
        actorId: actorId(actor),
        isAdmin: actor.role === 'admin',
        updates
      },
      { tx }
    );
    if (!didUpdate) throw applicationError('NOT_FOUND', 'Event not found or no changes made');
    return attachOne(await requireEvent(eventId, { tx }), { tx });
  }, context);
}

async function cancelEvent({ actor, eventId }, context) {
  return withTransaction(async (tx) => {
    const event = await requireEvent(eventId, { tx });
    assertEventManagement(actor, event);
    const didCancel = await Event.cancelByIdOwned(
      { eventId, actorId: actorId(actor), isAdmin: actor.role === 'admin' },
      { tx }
    );
    if (!didCancel) throw applicationError('NOT_FOUND', 'Event not found or already cancelled');
  }, context);
}

async function deleteEvent({ actor, eventId }, context) {
  return withTransaction(async (tx) => {
    if (!(await Event.lockById(eventId, { tx })))
      throw applicationError('NOT_FOUND', 'Event not found');
    const event = await requireEvent(eventId, { tx });
    assertEventManagement(actor, event);
    if (await Event.hasOutstandingStockOrReservations(eventId, { tx })) {
      throw applicationError(
        'CONFLICT',
        'Clear outstanding event stock and reservations before deleting the event'
      );
    }
    const didDelete = await Event.deleteByIdOwned(
      { eventId, actorId: actorId(actor), isAdmin: actor.role === 'admin' },
      { tx }
    );
    if (!didDelete) throw applicationError('NOT_FOUND', 'Event not found or already deleted');
  }, context);
}

async function getEventImagePath({ eventId, imageType }) {
  const image = await EventImage.findOne({ eventId, role: imageType });
  if (image)
    return {
      filePath: imageStorage.resolveStoragePath(image.relativePath),
      mimetype: image.mimetype,
      version: image.version
    };
  if (!config.imageMetadataReadsEnabled) {
    await requireEvent(eventId);
    const filePath = await imageStorage.findEventImage({ eventId, imageType });
    if (filePath) return { filePath, mimetype: 'image/png' };
  }
  throw applicationError(
    'NOT_FOUND',
    `${imageType === 'poster' ? 'Poster' : 'Thumbnail'} image file not found`
  );
}

module.exports = {
  listEvents,
  getEventById,
  listEventsByCategory,
  searchEventsByName,
  listRecommendedEvents,
  createEvent,
  updateEvent,
  cancelEvent,
  deleteEvent,
  getEventImagePath
};
