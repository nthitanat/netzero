// Pure text helpers for LINE messages. No I/O.

const ELLIPSIS = '…';
const REMOVED_LINK = '[link removed]';
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;
const LINK_BODY = '[^\\s<>"\'`)\\]]';
// Schemes that LINE or the phone turn into tappable actions even without "//".
const OPAQUE_SCHEMES =
  'mailto|tel|sms|smsto|line|javascript|data|vbscript|file|about|blob|intent|market|geo|callto|' +
  'skype|facetime|whatsapp|tg|viber|weixin|fb|ftp|sftp|ws|wss';

// One pass, leftmost match, so an allowed URL is consumed whole before anything inside it is seen.
const LINK_PATTERN = new RegExp(
  [
    // http(s) in any shape, including malformed "https:/host" and "https:host".
    `(?<web>(?<![\\w+.-])https?:[\\\\/]*${LINK_BODY}+)`,
    // any other scheme://, or a known scheme: without slashes.
    `(?<other>(?<![\\w+.-])[a-z][a-z0-9+.-]*:\\/\\/${LINK_BODY}*)`,
    `(?<opaque>(?<![\\w+.-])(?:${OPAQUE_SCHEMES}):${LINK_BODY}+)`,
    // protocol-relative "//host/path".
    `(?<relative>(?<![:\\w/.])\\/\\/${LINK_BODY}+)`,
    // bare host: labels, a dot, a 2+ letter TLD, then optional port and path.
    '(?<host>(?<![\\w.-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,}' +
      `(?::\\d{1,5})?(?:[/?#]${LINK_BODY}*)?(?![\\w-]))`
  ].join('|'),
  'gi'
);

// Never returns more than `maxChars` code points, the ellipsis included.
function capText(text, maxChars = 1000) {
  if (typeof text !== 'string') return '';
  const points = Array.from(text);
  if (points.length <= maxChars) return text;
  if (maxChars < 1) return '';
  return `${points.slice(0, maxChars - 1).join('')}${ELLIPSIS}`;
}

// LINE may count an astral character (emoji) as two characters, so this limit is in UTF-16 code
// units. The result, ellipsis included, never exceeds `maxUnits`.
function capUnits(text, maxUnits) {
  if (typeof text !== 'string') return '';
  if (text.length <= maxUnits) return text;
  if (maxUnits < 1) return '';
  let out = '';
  for (const point of Array.from(text)) {
    if (out.length + point.length > maxUnits - ELLIPSIS.length) break;
    out += point;
  }
  return `${out}${ELLIPSIS}`;
}

function allowedHostSet(allowedHosts) {
  return new Set(
    (Array.isArray(allowedHosts) ? allowedHosts : [])
      .filter((host) => typeof host === 'string' && host)
      .map((host) => host.toLowerCase())
  );
}

function isAllowedLink(token, kind, allowed) {
  let absolute = token;
  if (kind === 'web') {
    // Only a well-formed "scheme://host" can be allowed; "https:/host" and "https:\\host" cannot.
    if (!/^https?:\/\/[^\s/\\]/i.test(token)) return false;
  } else if (kind === 'host') {
    absolute = `https://${token}`;
  } else {
    return false;
  }
  try {
    const url = new URL(absolute);
    // A user-info part is a classic disguise ("https://allowed.example@evil.test").
    if (url.username || url.password) return false;
    return allowed.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

// Keeps links whose host is exactly in `allowedHosts` (case-insensitive) and replaces every other
// link-like token with a marker: http(s) URLs, any other scheme (line:, mailto:, tel:, ftp://, ...),
// protocol-relative "//host", malformed "https:/host", and bare "host.tld" or "www." text that LINE
// would auto-link. The allow-list is exact: subdomains and look-alike hosts need their own entry.
function stripLinks(text, allowedHosts) {
  if (typeof text !== 'string') return '';
  const allowed = allowedHostSet(allowedHosts);
  return text.replace(LINK_PATTERN, (...args) => {
    const match = args[0];
    const groups = args[args.length - 1];
    const kind = Object.keys(groups).find((name) => groups[name] !== undefined);
    const trailing = (match.match(TRAILING_PUNCTUATION) || [''])[0];
    const token = trailing ? match.slice(0, -trailing.length) : match;
    return isAllowedLink(token, kind, allowed) ? match : `${REMOVED_LINK}${trailing}`;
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

module.exports = { capText, capUnits, stripLinks, conversationKey };
