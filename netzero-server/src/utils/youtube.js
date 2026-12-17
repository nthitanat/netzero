const KEY_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const SHORT_HOSTS = new Set(['youtu.be']);
const WATCH_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com'
]);
const KEYED_PATHS = /^\/(?:shorts|embed|live|v)\/([^/]+)\/?$/;

function parseUrl(input) {
  try {
    // A pasted link often has no scheme; the host check below decides whether it is YouTube.
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
}

function keyOrNull(candidate) {
  return typeof candidate === 'string' && KEY_PATTERN.test(candidate) ? candidate : null;
}

// The 11-character key of a YouTube video from a link or a bare key; null for anything else,
// including other hosts and links that carry credentials.
function parseYoutubeKey(input) {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (KEY_PATTERN.test(text)) return text;
  if (!text || /\s/.test(text)) return null;
  const url = parseUrl(text);
  if (!url || !['https:', 'http:'].includes(url.protocol)) return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (SHORT_HOSTS.has(host)) return keyOrNull(url.pathname.slice(1).replace(/\/$/, ''));
  if (!WATCH_HOSTS.has(host)) return null;
  if (url.pathname === '/watch') return keyOrNull(url.searchParams.get('v'));
  return keyOrNull(KEYED_PATHS.exec(url.pathname)?.[1]);
}

module.exports = { parseYoutubeKey };
