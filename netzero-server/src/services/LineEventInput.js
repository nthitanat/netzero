// Reads one LINE webhook event into the few checked fields the event service uses (design 6.5,
// 7.3). The webhook validator passes events through whole, so every field is checked here.
// Pure and synchronous: anything unexpected gives null and the event is ignored.
const MAX_EVENT_AGE_MS = 300000;
const EVENT_ID = /^[0-9A-Za-z]{1,64}$/;
const USER_ID = /^U[0-9a-f]{32}$/;
const GROUP_ID = /^C[0-9a-f]{32}$/;
const MESSAGE_ID = /^[0-9]{1,32}$/;
const MAX_REPLY_TOKEN = 256;
const MAX_TEXT = 5000;

const hasId = (ids, id) =>
  ids instanceof Set ? ids.has(id) : Array.isArray(ids) && ids.includes(id);

function selfMentions(message) {
  const mentionees = message?.mention?.mentionees;
  return Array.isArray(mentionees)
    ? mentionees.filter((mentionee) => mentionee && mentionee.isSelf === true)
    : [];
}

// True for private chats; in a group only when the message tags the bot or Replies to one of
// the bot's stored messages. Room sources are never addressed (R-20).
function isAddressed(event, { botMessageIds } = {}) {
  const type = event?.source?.type;
  if (type === 'user') return true;
  if (type !== 'group') return false;
  if (selfMentions(event.message).length) return true;
  const quoted = event.message?.quotedMessageId;
  return typeof quoted === 'string' && MESSAGE_ID.test(quoted) && hasId(botMessageIds, quoted);
}

// The text without the bot's own tag(s), so the AI sees only the question.
function withoutSelfMentions(text, message) {
  const ranges = selfMentions(message)
    .filter(
      ({ index, length }) =>
        Number.isSafeInteger(index) &&
        Number.isSafeInteger(length) &&
        index >= 0 &&
        length > 0 &&
        index + length <= text.length
    )
    .sort((a, b) => b.index - a.index);
  let result = text;
  let floor = Infinity;
  for (const { index, length } of ranges) {
    if (index + length > floor) continue; // overlapping ranges: keep the first cut only
    result = result.slice(0, index) + result.slice(index + length);
    floor = index;
  }
  return result.replace(/\s+/g, ' ').trim();
}

const POSTBACK_ACTIONS = new Set(['catalog', 'my_reservations', 'link', 'help']);
const MAX_POSTBACK_DATA = 300;

// The rich menu's `action=<name>` postback data; anything else is not ours and gives null.
function postbackAction(postback) {
  const data = postback?.data;
  if (typeof data !== 'string' || data.length > MAX_POSTBACK_DATA) return null;
  const action = new URLSearchParams(data).get('action');
  return POSTBACK_ACTIONS.has(action) ? action : null;
}

// The fields every event we answer shares, or null. Room sources are ignored before any
// conversation key is made (R-20).
function readEnvelope(event, now) {
  if (event.mode !== undefined && event.mode !== 'active') return null;
  const { webhookEventId: eventId, replyToken, timestamp, source } = event;
  if (typeof eventId !== 'string' || !EVENT_ID.test(eventId)) return null;
  if (!Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > MAX_EVENT_AGE_MS) return null;
  if (typeof replyToken !== 'string' || !replyToken || replyToken.length > MAX_REPLY_TOKEN) {
    return null;
  }
  if (!source || (source.type !== 'user' && source.type !== 'group')) return null;
  if (typeof source.userId !== 'string' || !USER_ID.test(source.userId)) return null;
  const isGroup = source.type === 'group';
  if (isGroup && (typeof source.groupId !== 'string' || !GROUP_ID.test(source.groupId))) {
    return null;
  }
  return {
    event,
    eventId,
    replyToken,
    sourceType: source.type,
    isGroup,
    userId: source.userId,
    groupId: isGroup ? source.groupId : null
  };
}

// Follow and postback events are answered by code (design 7.3), never by the AI. `my_reservations`
// is private data, so it is ignored in a group. Whoever taps or follows is the addressee.
function readCodeEvent(event, now) {
  const envelope = readEnvelope(event, now);
  if (!envelope) return null;
  if (event.type === 'follow') {
    if (envelope.isGroup) return null;
    return { ...envelope, kind: 'follow', action: 'follow', addressed: true };
  }
  const action = postbackAction(event.postback);
  if (!action || (envelope.isGroup && action === 'my_reservations')) return null;
  return { ...envelope, kind: 'postback', action, addressed: true };
}

function readLineEvent(event, now) {
  if (!event || typeof event !== 'object') return null;
  if (event.type === 'follow' || event.type === 'postback') return readCodeEvent(event, now);
  if (event.type !== 'message') return null;
  const envelope = readEnvelope(event, now);
  const { message } = event;
  if (!envelope || !message || typeof message !== 'object') return null;
  if (typeof message.type !== 'string') return null;
  const { isGroup } = envelope;
  const messageType = message.type;
  if (isGroup && messageType !== 'text') return null; // no reply to non-text in groups
  let text = '';
  if (messageType === 'text') {
    if (typeof message.text !== 'string' || message.text.length > MAX_TEXT) return null;
    text = withoutSelfMentions(message.text, message);
  }
  // A group message is addressed now (tag), possibly (Reply, checked against stored ids later),
  // or not at all (ignored here).
  const addressed = isAddressed(event, { botMessageIds: new Set() });
  const quotedMessageId =
    typeof message.quotedMessageId === 'string' && MESSAGE_ID.test(message.quotedMessageId)
      ? message.quotedMessageId
      : null;
  if (!addressed && !quotedMessageId) return null;
  return { ...envelope, kind: 'message', messageType, text, addressed, quotedMessageId };
}

module.exports = { readLineEvent, isAddressed, MAX_EVENT_AGE_MS };
