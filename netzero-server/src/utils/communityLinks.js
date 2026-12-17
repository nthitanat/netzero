// Design 5.4: the kind of a community link is checked here, not by an enum, so a new kind is a
// code change without a schema change.
const LINK_KINDS = Object.freeze([
  'website',
  'facebook',
  'instagram',
  'line',
  'line_oa',
  'youtube',
  'tiktok',
  'phone',
  'email',
  'learn_more',
  'other'
]);
const WEB_KINDS = new Set(['website', 'facebook', 'instagram', 'youtube', 'tiktok', 'learn_more']);
const PRIVATE_BY_DEFAULT = new Set(['phone', 'email']);
const MAX_VALUE_LENGTH = 500;
const PHONE = /^(?=.*\d)[0-9 +\-()]{6,20}$/;
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const LINE_ID = /^@?[A-Za-z0-9._-]{1,50}$/;
// Free text for `other` becomes a URL check as soon as it starts like one (`scheme:` and then
// text), so a `javascript:` value is never stored as "text".
// Browsers drop tabs and newlines anywhere in a URL and control characters at its ends, so a
// control character in a value could hide a `javascript:` scheme. None is accepted.
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;
const LOOKS_LIKE_URL = /^[a-z][a-z0-9+.-]*:\S/i;

function httpsUrlProblem(value) {
  if (/\s/.test(value)) return 'must be an https:// address';
  let url;
  try {
    url = new URL(value);
  } catch {
    return 'must be an https:// address';
  }
  if (url.protocol !== 'https:' || !url.hostname) return 'must be an https:// address';
  if (url.username || url.password) return 'must not contain a user name or password';
  return null;
}

// Returns null when the value is acceptable for the kind, otherwise a short reason.
function validateLinkValue(kind, value) {
  if (!LINK_KINDS.includes(kind)) return 'kind is not supported';
  if (typeof value !== 'string' || value.trim() === '') return 'value is required';
  if (CONTROL_CHARACTERS.test(value)) return 'value must not contain control characters';
  if (value.length > MAX_VALUE_LENGTH)
    return `value must be at most ${MAX_VALUE_LENGTH} characters`;
  if (WEB_KINDS.has(kind)) return httpsUrlProblem(value);
  if (kind === 'other') return LOOKS_LIKE_URL.test(value.trim()) ? httpsUrlProblem(value) : null;
  if (kind === 'phone') {
    return PHONE.test(value) ? null : 'phone must be 6 to 20 digits, spaces, +, - or parentheses';
  }
  if (kind === 'email') return value.length <= 254 && EMAIL.test(value) ? null : 'email is invalid';
  // line and line_oa
  if (LINE_ID.test(value)) return null;
  return /^https:\/\//i.test(value)
    ? httpsUrlProblem(value)
    : 'must be a LINE id or an https:// address';
}

// Phone numbers and email addresses are private unless a head chooses to publish them (C9).
function defaultIsPublic(kind) {
  return !PRIVATE_BY_DEFAULT.has(kind);
}

// Link labels are shown as text; control characters have no place in them either.
function hasControlCharacters(text) {
  return typeof text === 'string' && CONTROL_CHARACTERS.test(text);
}

module.exports = { LINK_KINDS, validateLinkValue, defaultIsPublic, hasControlCharacters };
