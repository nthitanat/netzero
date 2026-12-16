const { pool } = require('../config/database');
const CommunityMember = require('./CommunityMember');

const EVENT_COLUMNS = `
  e.id, e.title, e.description, e.event_date, e.location, e.category, e.organizer,
  e.organizer_user_id, e.contact_email, e.contact_phone, e.max_participants,
  e.current_participants, e.registration_deadline, e.status, e.created_at, e.updated_at,
  e.isRecommended, e.community_id, c.slug AS community_slug,
  c.name_th AS community_name_th, c.name_en AS community_name_en
`;
const EVENT_FROM = 'FROM events e LEFT JOIN communities c ON c.id = e.community_id';
const UPDATE_COLUMNS = Object.freeze({
  title: 'title',
  description: 'description',
  eventDate: 'event_date',
  location: 'location',
  category: 'category',
  organizer: 'organizer',
  contactEmail: 'contact_email',
  contactPhone: 'contact_phone',
  maxParticipants: 'max_participants',
  registrationDeadline: 'registration_deadline',
  status: 'status',
  communityId: 'community_id'
});

function formatDateTime(value) {
  if (value === null) return null;
  return new Date(value).toISOString().slice(0, 19).replace('T', ' ');
}

function mapEvent(row) {
  return {
    eventId: row.id,
    title: row.title,
    description: row.description,
    eventDate: row.event_date,
    location: row.location,
    category: row.category,
    organizer: row.organizer,
    organizerId: row.organizer_user_id,
    contactEmail: row.contact_email,
    contactPhone: row.contact_phone,
    maxParticipants: row.max_participants,
    currentParticipants: row.current_participants ?? 0,
    registrationDeadline: row.registration_deadline,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isRecommended: Boolean(row.isRecommended),
    communityId: row.community_id ?? null,
    community: row.community_id
      ? {
          communityId: row.community_id,
          slug: row.community_slug,
          nameTh: row.community_name_th,
          nameEn: row.community_name_en
        }
      : null
  };
}

async function findAll({ limit, offset } = {}, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${EVENT_COLUMNS} ${EVENT_FROM} ORDER BY e.created_at DESC LIMIT ? OFFSET ?`,
    [String(limit), String(offset)]
  );
  return rows.map(mapEvent);
}

// lock 'share' returns the latest committed row and holds it until the caller's transaction ends.
async function findById(eventId, { tx, lock } = {}) {
  if (lock && (lock !== 'share' || !tx)) throw new Error('Event lock requires a transaction');
  const database = tx || pool;
  const [rows] = await database.execute(
    `SELECT ${EVENT_COLUMNS} ${EVENT_FROM} WHERE e.id = ?${lock ? ' FOR SHARE OF e' : ''}`,
    [eventId]
  );
  return rows[0] ? mapEvent(rows[0]) : null;
}

async function findByCategory(category, { limit, offset } = {}, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `
    SELECT ${EVENT_COLUMNS} ${EVENT_FROM} WHERE e.category = ? AND e.status = 'active'
    ORDER BY e.created_at DESC LIMIT ? OFFSET ?
  `,
    [category, String(limit), String(offset)]
  );
  return rows.map(mapEvent);
}

async function findByName(name, { limit, offset } = {}, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `
    SELECT ${EVENT_COLUMNS} ${EVENT_FROM} WHERE e.title LIKE ? AND e.status = 'active'
    ORDER BY e.created_at DESC LIMIT ? OFFSET ?
  `,
    [`%${name}%`, String(limit), String(offset)]
  );
  return rows.map(mapEvent);
}

async function findRecommended({ limit, offset } = {}, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    `
    SELECT ${EVENT_COLUMNS} ${EVENT_FROM} WHERE e.isRecommended = 1 AND e.status = 'active'
    ORDER BY e.created_at DESC LIMIT ? OFFSET ?
  `,
    [String(limit), String(offset)]
  );
  return rows.map(mapEvent);
}

async function insert(event, { tx }) {
  const [result] = await tx.execute(
    `
    INSERT INTO events (
      title, description, event_date, location, category, organizer, organizer_user_id,
      contact_email, contact_phone, max_participants, registration_deadline,
      status, isRecommended, community_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
    [
      event.title,
      event.description ?? null,
      formatDateTime(event.eventDate),
      event.location ?? null,
      event.category ?? null,
      event.organizer ?? null,
      event.organizerId,
      event.contactEmail ?? null,
      event.contactPhone ?? null,
      event.maxParticipants ?? 0,
      formatDateTime(event.registrationDeadline ?? null),
      event.status,
      event.isRecommended ? 1 : 0,
      event.communityId ?? null
    ]
  );
  return result.insertId;
}

async function hasOrganizer({ eventId, userId }, { tx } = {}) {
  const database = tx || pool;
  const [rows] = await database.execute(
    'SELECT 1 FROM events WHERE id = ? AND organizer_user_id = ?' + (tx ? ' FOR SHARE' : ''),
    [eventId, userId]
  );
  return rows.length > 0;
}

async function lockById(eventId, { tx }) {
  const [rows] = await tx.execute('SELECT id FROM events WHERE id = ? FOR UPDATE', [eventId]);
  return rows.length > 0;
}

async function hasOutstandingStockOrReservations(eventId, { tx }) {
  const [assignments] = await tx.execute(
    'SELECT id FROM event_products WHERE event_id = ? AND stock_quantity > 0 LIMIT 1 FOR UPDATE',
    [eventId]
  );
  if (assignments.length) return true;
  const [reservations] = await tx.execute(
    "SELECT reservation_id FROM product_reservations WHERE event_id = ? AND status IN ('pending', 'confirmed') LIMIT 1 FOR UPDATE",
    [eventId]
  );
  return reservations.length > 0;
}

// Writes run after EventService locked the row and checked rights; `expected` is what it checked.
async function updateById({ eventId, expected, updates }, { tx }) {
  const fields = Object.entries(updates).filter(([name]) => UPDATE_COLUMNS[name]);
  if (fields.length === 0) return false;
  const assignments = fields.map(([name]) => `e.${UPDATE_COLUMNS[name]} = ?`).join(', ');
  const values = fields.map(([name, value]) =>
    name === 'eventDate' || name === 'registrationDeadline' ? formatDateTime(value) : value
  );
  const [result] = await tx.execute(
    `
    UPDATE events e
    SET ${assignments}, e.updated_at = CURRENT_TIMESTAMP
    WHERE e.id = ? AND e.organizer_user_id <=> ? AND e.community_id <=> ?
  `,
    [...values, eventId, expected.organizerId, expected.communityId]
  );
  return result.affectedRows > 0;
}

async function cancelById({ eventId, expected }, { tx }) {
  const [result] = await tx.execute(
    `
    UPDATE events e
    SET e.status = 'cancelled', e.updated_at = CURRENT_TIMESTAMP
    WHERE e.id = ? AND e.organizer_user_id <=> ? AND e.community_id <=> ?
      AND e.status <> 'cancelled'
  `,
    [eventId, expected.organizerId, expected.communityId]
  );
  return result.affectedRows > 0;
}

async function deleteById({ eventId, expected }, { tx }) {
  const [result] = await tx.execute(
    'DELETE FROM events WHERE id = ? AND organizer_user_id <=> ? AND community_id <=> ?',
    [eventId, expected.organizerId, expected.communityId]
  );
  return result.affectedRows > 0;
}

async function findManaged({ userId, limit, offset }, { tx } = {}) {
  const database = tx || pool;
  const managed = CommunityMember.managedEventCondition({ alias: 'e', userId });
  const [rows] = await database.execute(
    `SELECT ${EVENT_COLUMNS} ${EVENT_FROM} WHERE ${managed.clause}
     ORDER BY e.created_at DESC LIMIT ? OFFSET ?`,
    [...managed.values, String(limit), String(offset)]
  );
  return rows.map(mapEvent);
}

module.exports = {
  hasOrganizer,
  lockById,
  hasOutstandingStockOrReservations,
  findAll,
  findById,
  findByCategory,
  findByName,
  findRecommended,
  findManaged,
  insert,
  updateById,
  cancelById,
  deleteById
};
