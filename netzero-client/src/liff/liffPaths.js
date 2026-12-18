// Checks for values that arrive in LIFF page URLs.

// `next` (from the account notice) may only name another LIFF page of this app: a path under
// /liff/ made of plain path and query characters. No `//`, `..`, scheme, backslash or percent
// sign, so neither encoded nor decoded tricks can leave the app.
const NEXT_PATTERN = /^\/liff\/[A-Za-z0-9_\-./?=&]*$/;
export function safeNext(value) {
  if (typeof value !== 'string' || value.length > 512 || !NEXT_PATTERN.test(value)) return null;
  if (value.includes('//') || value.includes('..')) return null;
  return value;
}

// Undo ids, order-ticket ids and similar: 32 random bytes as base64url (43 characters).
export const isUndoId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
