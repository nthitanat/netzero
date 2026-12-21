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

// LINE opens https://liff.line.me/<liffId>#/liff/reserve?ticket=… and hands the part after the id
// to the endpoint page as the liff.state query value; liff.init() normally moves the page there.
// If the page is still on the bare endpoint after init, this gives the hash route to use: only
// one of this app's own hash routes, with plain query characters, or null.
const STATE_ROUTE = /^\/?(#\/(?:liff\/[a-z-]+|auth\/asem-complete)(?:\?[A-Za-z0-9_\-.=&%]*)?)$/;
export function hashRouteFromLiffState(search) {
  let state;
  try {
    state = new URLSearchParams(search || '').get('liff.state');
  } catch {
    return null;
  }
  if (typeof state !== 'string' || state.length > 1024) return null;
  const match = state.match(STATE_ROUTE);
  return match ? match[1] : null;
}
