const config = require('../config/env');
const Event = require('../models/Event');
const EventImage = require('../models/EventImage');
const UserEvent = require('../models/UserEvent');
const imageStorage = require('../adapters/eventImageStorage');
const { withTransaction } = require('../config/database');
const { applicationError } = require('../errors/applicationError');
const { assertCanManageEvent, assertCanUseCommunity } = require('./CommunityAccessService');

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

async function lockEventForWrite({ actor, eventId }, { tx }) {
  if (!(await Event.lockById(eventId, { tx })))
    throw applicationError('NOT_FOUND', 'Event not found');
  const event = await requireEvent(eventId, { tx });
  await assertCanManageEvent({ actor, event }, { tx, lock: 'share' });
  return event;
}

function checkedOwnership(event) {
  return { organizerId: event.organizerId ?? null, communityId: event.communityId ?? null };
}

function assertCommunityProvided(communityId) {
  if (config.events.communityRequired && (communityId === undefined || communityId === null)) {
    throw applicationError('VALIDATION', 'community_id is required');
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

async function getMyEvents({ actor, page }) {
  return attachImages(await Event.findManaged({ userId: actorId(actor), ...pageOptions(page) }));
}

async function createEvent({ actor, data }, context) {
  if (new Date(data.eventDate) <= new Date()) {
    throw applicationError('VALIDATION', 'Event date must be in the future');
  }
  assertCommunityProvided(data.communityId);
  return withTransaction(async (tx) => {
    if (data.communityId !== undefined && data.communityId !== null) {
      await assertCanUseCommunity(
        { actor, communityId: data.communityId, requiredRole: 'head' },
        { tx }
      );
    }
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
    const event = await lockEventForWrite({ actor, eventId }, { tx });
    if (updates.eventDate !== undefined && new Date(updates.eventDate) <= new Date()) {
      throw applicationError('VALIDATION', 'Event date must be in the future');
    }
    if (updates.communityId !== undefined && updates.communityId !== event.communityId) {
      assertCommunityProvided(updates.communityId);
      if (updates.communityId !== null) {
        await assertCanUseCommunity(
          { actor, communityId: updates.communityId, requiredRole: 'head' },
          { tx }
        );
      }
    }
    const didUpdate = await Event.updateById(
      { eventId, expected: checkedOwnership(event), updates },
      { tx }
    );
    if (!didUpdate) throw applicationError('NOT_FOUND', 'Event not found or no changes made');
    return attachOne(await requireEvent(eventId, { tx }), { tx });
  }, context);
}

async function cancelEvent({ actor, eventId }, context) {
  return withTransaction(async (tx) => {
    const event = await lockEventForWrite({ actor, eventId }, { tx });
    const didCancel = await Event.cancelById(
      { eventId, expected: checkedOwnership(event) },
      { tx }
    );
    if (!didCancel) throw applicationError('NOT_FOUND', 'Event not found or already cancelled');
  }, context);
}

async function deleteEvent({ actor, eventId }, context) {
  return withTransaction(async (tx) => {
    const event = await lockEventForWrite({ actor, eventId }, { tx });
    if (await Event.hasOutstandingStockOrReservations(eventId, { tx })) {
      throw applicationError(
        'CONFLICT',
        'Clear outstanding event stock and reservations before deleting the event'
      );
    }
    const didDelete = await Event.deleteById(
      { eventId, expected: checkedOwnership(event) },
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
  getMyEvents,
  createEvent,
  updateEvent,
  cancelEvent,
  deleteEvent,
  getEventImagePath
};
