// Pure text helpers for LINE messages. No I/O.

const LINK_PATTERN = /(?:https?:\/\/|(?<![\w@./-])www\.)[^\s<>"'`)\]]+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;
const REMOVED_LINK = '[link removed]';

// Cuts to `maxChars` code points (not UTF-16 units, so emoji and Thai marks are not split) and
// appends an ellipsis when something was cut.
function capText(text, maxChars = 1000) {
  if (typeof text !== 'string') return '';
  const points = Array.from(text);
  return points.length <= maxChars ? text : `${points.slice(0, maxChars).join('')}…`;
}

function allowedHostSet(allowedHosts) {
  return new Set(
    (Array.isArray(allowedHosts) ? allowedHosts : [])
      .filter((host) => typeof host === 'string' && host)
      .map((host) => host.toLowerCase())
  );
}

function isAllowedLink(token, allowed) {
  const absolute = /^www\./i.test(token) ? `https://${token}` : token;
  try {
    const url = new URL(absolute);
    // A user-info part is a classic disguise ("https://allowed.example@evil.test").
    if (url.username || url.password) return false;
    return allowed.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

// Keeps http(s) links whose host is exactly in `allowedHosts` (case-insensitive) and replaces
// every other http(s) or bare "www." link with a marker. The allow-list is exact: subdomains and
// look-alike hosts are not allowed unless listed.
function stripLinks(text, allowedHosts) {
  if (typeof text !== 'string') return '';
  const allowed = allowedHostSet(allowedHosts);
  return text.replace(LINK_PATTERN, (match) => {
    const trailing = (match.match(TRAILING_PUNCTUATION) || [''])[0];
    const token = trailing ? match.slice(0, -trailing.length) : match;
    return isAllowedLink(token, allowed) ? match : `${REMOVED_LINK}${trailing}`;
  });
}

function requiredId(value, name) {
  if (typeof value !== 'string' || !value) throw new Error(`conversationKey needs ${name}`);
  return value;
}

// One history per person in a private chat; one per person per group, so two members of a group
// never share a conversation.
function conversationKey({ sourceType, groupId, userId } = {}) {
  if (sourceType === 'user') return `line:user:${requiredId(userId, 'userId')}`;
  if (sourceType === 'group') {
    return `line:group:${requiredId(groupId, 'groupId')}:${requiredId(userId, 'userId')}`;
  }
  throw new Error('Unknown LINE source type');
}

module.exports = { capText, stripLinks, conversationKey };
