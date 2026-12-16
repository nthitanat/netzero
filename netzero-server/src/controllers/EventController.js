const config = require('../config/env');
const EventService = require('../services/EventService');
const { sendSuccess } = require('../middleware/response');

const { sendImage } = require('../middleware/imageResponse');
const { serializeCommunityRef } = require('./communitySerializer');

function serializeEvent(event) {
  const imageUrlBase = config.publicApiBase + '/events/' + event.eventId;
  return {
    id: event.eventId,
    thumbnail_url:
      !config.imageMetadataReadsEnabled || event.images?.some((image) => image.role === 'thumbnail')
        ? `${imageUrlBase}/thumbnail`
        : null,
    poster_url:
      !config.imageMetadataReadsEnabled || event.images?.some((image) => image.role === 'poster')
        ? `${imageUrlBase}/poster`
        : null,
    title: event.title,
    description: event.description,
    event_date: event.eventDate,
    location: event.location,
    category: event.category,
    organizer: event.organizer,
    contact_email: event.contactEmail,
    contact_phone: event.contactPhone,
    max_participants: event.maxParticipants,
    current_participants: event.currentParticipants,
    registration_deadline: event.registrationDeadline,
    status: event.status,
    created_at: event.createdAt,
    updated_at: event.updatedAt,
    isRecommended: event.isRecommended,
    community_id: event.communityId ?? null,
    community: serializeCommunityRef(event.community)
  };
}

function mapEventInput(body) {
  const fields = {
    title: 'title',
    description: 'description',
    event_date: 'eventDate',
    location: 'location',
    category: 'category',
    organizer: 'organizer',
    contact_email: 'contactEmail',
    contact_phone: 'contactPhone',
    max_participants: 'maxParticipants',
    registration_deadline: 'registrationDeadline',
    status: 'status',
    isRecommended: 'isRecommended',
    community_id: 'communityId'
  };
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([apiName]) => body[apiName] !== undefined)
      .map(([apiName, domainName]) => [domainName, body[apiName]])
  );
}

async function getAllEvents(req, res) {
  const events = await EventService.listEvents({ page: req.validated.query });
  return sendSuccess(res, {
    message: 'Events retrieved successfully',
    data: events.map(serializeEvent),
    count: events.length
  });
}

async function getEventById(req, res) {
  const event = await EventService.getEventById({ eventId: req.validated.params.id });
  return sendSuccess(res, { message: 'Event retrieved successfully', data: serializeEvent(event) });
}

async function getEventImage(req, res, next, imageType) {
  const image = await EventService.getEventImagePath({
    eventId: req.validated.params.id,
    imageType
  });
  req.executionContext?.signal.throwIfAborted();
  const missingMessage =
    imageType === 'poster' ? 'Poster image file not found' : 'Thumbnail image file not found';
  return sendImage(res, next, { image, missingMessage });
}

async function getEventPosterImage(req, res, next) {
  return getEventImage(req, res, next, 'poster');
}

async function getEventThumbnail(req, res, next) {
  return getEventImage(req, res, next, 'thumbnail');
}

async function getEventsByCategory(req, res) {
  const category = req.validated.params.category;
  const events = await EventService.listEventsByCategory({
    category,
    page: req.validated.query
  });
  return sendSuccess(res, {
    message: `Events in category '${category}' retrieved successfully`,
    data: events.map(serializeEvent),
    count: events.length,
    category
  });
}

async function getEventByName(req, res) {
  const name = req.validated.params.name;
  const events = await EventService.searchEventsByName({ name, page: req.validated.query });
  return sendSuccess(res, {
    message: `Events matching '${name}' retrieved successfully`,
    data: events.map(serializeEvent),
    count: events.length,
    searchTerm: name
  });
}

async function getRecommendedEvents(req, res) {
  const events = await EventService.listRecommendedEvents({ page: req.validated.query });
  return sendSuccess(res, {
    message: 'Recommended events retrieved successfully',
    data: events.map(serializeEvent),
    count: events.length
  });
}

async function getMyEvents(req, res) {
  const events = await EventService.getMyEvents({ actor: req.user, page: req.validated.query });
  return sendSuccess(res, {
    message: 'Managed events retrieved successfully',
    data: events.map(serializeEvent),
    count: events.length
  });
}

async function createEvent(req, res) {
  const event = await EventService.createEvent(
    {
      actor: req.user,
      data: mapEventInput(req.validated.body)
    },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Event created successfully',
    data: serializeEvent(event),
    statusCode: 201
  });
}

async function deleteEvent(req, res) {
  await EventService.deleteEvent(
    { actor: req.user, eventId: req.validated.params.id },
    req.executionContext
  );
  return sendSuccess(res, { message: 'Event deleted successfully' });
}

async function cancelEvent(req, res) {
  await EventService.cancelEvent(
    { actor: req.user, eventId: req.validated.params.id },
    req.executionContext
  );
  return sendSuccess(res, { message: 'Event cancelled successfully' });
}

async function updateEvent(req, res) {
  const event = await EventService.updateEvent(
    {
      actor: req.user,
      eventId: req.validated.params.id,
      updates: mapEventInput(req.validated.body)
    },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Event updated successfully',
    data: serializeEvent(event)
  });
}

module.exports = {
  getAllEvents,
  getMyEvents,
  getEventById,
  getEventPosterImage,
  getEventThumbnail,
  getEventsByCategory,
  getEventByName,
  getRecommendedEvents,
  createEvent,
  deleteEvent,
  cancelEvent,
  updateEvent
};
