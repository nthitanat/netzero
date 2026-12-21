// Where the LIFF pages live (ruling R-22): `${PUBLIC_URL}/liff/`. Development serves the app
// under PUBLIC_URL=/netzero, so LIFF is /netzero/liff/. Production builds use homepage "."
// (PUBLIC_URL=.), which names no path, so the app's directory comes from the page's own
// location instead. The ASEM redirect URI built here must equal the server's
// NETZERO_LIFF_APP_URL. This module stays tiny: the website entry imports it.
const LIFF_DIR = 'liff/';

const directoryOf = pathname => pathname.slice(0, pathname.lastIndexOf('/') + 1) || '/';
const withSlash = path => (path.endsWith('/') ? path : path + '/');

function appBasePath(publicUrl, pathname) {
  const url = publicUrl || '';
  if (url === '' || url.startsWith('/')) return withSlash(url);
  if (/^https?:\/\//i.test(url)) return withSlash(new URL(url).pathname);
  // Relative (".", "./"): the page is either the app's own directory or its liff/ directory.
  const directory = directoryOf(pathname);
  return directory.endsWith('/' + LIFF_DIR) ? directory.slice(0, -LIFF_DIR.length) : directory;
}

export function liffBasePath({ publicUrl = process.env.PUBLIC_URL, pathname = window.location.pathname } = {}) {
  return appBasePath(publicUrl, pathname) + LIFF_DIR;
}

export function isLiffPath({ publicUrl = process.env.PUBLIC_URL, pathname = window.location.pathname } = {}) {
  return pathname.startsWith(liffBasePath({ publicUrl, pathname }));
}

// An absolute URL of the LIFF page, plus an optional hash route ('#/liff/link').
export function liffPageUrl(hash = '', { origin = window.location.origin, publicUrl = process.env.PUBLIC_URL,
  pathname = window.location.pathname } = {}) {
  return origin + liffBasePath({ publicUrl, pathname }) + hash;
}
