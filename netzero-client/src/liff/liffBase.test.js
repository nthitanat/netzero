import { isLiffPath, liffBasePath, liffPageUrl } from './liffBase';

// Ruling R-22: the LIFF pages live at `${PUBLIC_URL}/liff/`. Development serves the app under
// /netzero/ (PUBLIC_URL=/netzero); production builds use homepage "." (PUBLIC_URL=.), so the
// path then comes from the page's own location.
const cases = [
  { publicUrl: '', pathname: '/liff/', base: '/liff/' },
  { publicUrl: '/', pathname: '/liff/', base: '/liff/' },
  { publicUrl: '/netzero', pathname: '/netzero/liff/', base: '/netzero/liff/' },
  { publicUrl: '/netzero/', pathname: '/netzero/liff/index.html', base: '/netzero/liff/' },
  { publicUrl: 'https://glocal.localhost:3022/netzero', pathname: '/netzero/liff/', base: '/netzero/liff/' },
  { publicUrl: '.', pathname: '/netzero/liff/', base: '/netzero/liff/' },
  { publicUrl: '.', pathname: '/netzero/', base: '/netzero/liff/' },
  { publicUrl: '.', pathname: '/netzero/index.html', base: '/netzero/liff/' },
  { publicUrl: '.', pathname: '/liff/', base: '/liff/' },
  { publicUrl: './', pathname: '/', base: '/liff/' },
  { publicUrl: undefined, pathname: '/liff/', base: '/liff/' }
];

test.each(cases)('base for PUBLIC_URL $publicUrl at $pathname is $base', ({ publicUrl, pathname, base }) => {
  expect(liffBasePath({ publicUrl, pathname })).toBe(base);
});

test('the LIFF entry starts only under the LIFF base path', () => {
  expect(isLiffPath({ publicUrl: '/netzero', pathname: '/netzero/liff/' })).toBe(true);
  expect(isLiffPath({ publicUrl: '/netzero', pathname: '/netzero/liff/index.html' })).toBe(true);
  expect(isLiffPath({ publicUrl: '/netzero', pathname: '/netzero/' })).toBe(false);
  expect(isLiffPath({ publicUrl: '/netzero', pathname: '/liff/' })).toBe(false);
  expect(isLiffPath({ publicUrl: '/netzero', pathname: '/netzero/liffy/' })).toBe(false);
  expect(isLiffPath({ publicUrl: '', pathname: '/liff/' })).toBe(true);
  expect(isLiffPath({ publicUrl: '', pathname: '/' })).toBe(false);
  expect(isLiffPath({ publicUrl: '.', pathname: '/netzero/liff/' })).toBe(true);
  expect(isLiffPath({ publicUrl: '.', pathname: '/netzero/' })).toBe(false);
});

test('page URLs equal NETZERO_LIFF_APP_URL in development and production', () => {
  expect(liffPageUrl('', { origin: 'https://glocal.localhost:3022', publicUrl: '/netzero', pathname: '/netzero/liff/' }))
    .toBe('https://glocal.localhost:3022/netzero/liff/');
  expect(liffPageUrl('', { origin: 'https://engagement.chula.ac.th', publicUrl: '.', pathname: '/netzero/liff/' }))
    .toBe('https://engagement.chula.ac.th/netzero/liff/');
  expect(liffPageUrl('#/liff/link', { origin: 'https://x.test', publicUrl: '', pathname: '/liff/' }))
    .toBe('https://x.test/liff/#/liff/link');
});

test('defaults read PUBLIC_URL and the current location at call time', () => {
  const saved = process.env.PUBLIC_URL;
  try {
    process.env.PUBLIC_URL = '/netzero';
    window.history.pushState({}, '', '/netzero/liff/');
    expect(liffBasePath()).toBe('/netzero/liff/');
    expect(isLiffPath()).toBe(true);
    expect(liffPageUrl()).toBe(window.location.origin + '/netzero/liff/');
  } finally {
    process.env.PUBLIC_URL = saved;
    window.history.pushState({}, '', '/');
  }
});
