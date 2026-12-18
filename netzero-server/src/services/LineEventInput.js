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

function readLineEvent(event, now) {
  if (!event || typeof event !== 'object' || event.type !== 'message') return null;
  if (event.mode !== undefined && event.mode !== 'active') return null;
  const { webhookEventId: eventId, replyToken, timestamp, source, message } = event;
  if (typeof eventId !== 'string' || !EVENT_ID.test(eventId)) return null;
  if (!Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > MAX_EVENT_AGE_MS) return null;
  if (typeof replyToken !== 'string' || !replyToken || replyToken.length > MAX_REPLY_TOKEN) {
    return null;
  }
  // Room sources are ignored before any conversation key is made (R-20).
  if (!source || (source.type !== 'user' && source.type !== 'group')) return null;
  if (typeof source.userId !== 'string' || !USER_ID.test(source.userId)) return null;
  const isGroup = source.type === 'group';
  if (isGroup && (typeof source.groupId !== 'string' || !GROUP_ID.test(source.groupId))) {
    return null;
  }
  if (!message || typeof message !== 'object' || typeof message.type !== 'string') return null;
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
  return {
    event,
    eventId,
    replyToken,
    sourceType: source.type,
    isGroup,
    userId: source.userId,
    groupId: isGroup ? source.groupId : null,
    messageType,
    text,
    addressed,
    quotedMessageId
  };
}

module.exports = { readLineEvent, isAddressed, MAX_EVENT_AGE_MS };
