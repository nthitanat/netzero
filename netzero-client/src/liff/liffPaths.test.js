import { hashRouteFromLiffState, isUndoId, safeNext } from './liffPaths';

test('next accepts only same-app LIFF hash paths', () => {
  expect(safeNext('/liff/reserve?ticket=' + 'a'.repeat(43))).toBe('/liff/reserve?ticket=' + 'a'.repeat(43));
  expect(safeNext('/liff/reservations')).toBe('/liff/reservations');
});

test('next refuses open redirects and encoded variants', () => {
  const refused = [
    null, undefined, '', 'liff/reserve', '/market', '/liffx/reserve', '/liff', 'https://evil.example/liff/',
    '//evil.example/liff/', '/liff//evil.example', '/liff/..//evil.example', '/liff/../market',
    '/liff/\\evil.example', '/liff/%2F%2Fevil.example', '/liff/%2f', '/liff/%5Cevil', '/liff/%3Aevil',
    '/liff/javascript:alert(1)', '/liff/x?u=https://evil.example', '/liff/ reserve', '/liff/\nreserve',
    '%2Fliff%2Freserve', '/liff/reserve#//evil', 42, { toString: () => '/liff/reserve' }
  ];
  for (const value of refused) expect(safeNext(value)).toBeNull();
});

test('undo ids are 43-character base64url', () => {
  expect(isUndoId('a'.repeat(43))).toBe(true);
  expect(isUndoId('A-_' + '9'.repeat(40))).toBe(true);
  for (const value of [null, '', 'a'.repeat(42), 'a'.repeat(44), 'a'.repeat(42) + '=', 'a'.repeat(42) + '/']) {
    expect(isUndoId(value)).toBe(false);
  }
});

test('hashRouteFromLiffState accepts only this app\'s own hash routes', () => {
  const q = state => '?liff.state=' + encodeURIComponent(state);
  expect(hashRouteFromLiffState(q('/#/liff/reserve?ticket=abc_-1'))).toBe('#/liff/reserve?ticket=abc_-1');
  expect(hashRouteFromLiffState(q('#/liff/undo?change=x'))).toBe('#/liff/undo?change=x');
  expect(hashRouteFromLiffState(q('/#/auth/asem-complete?code=c&state=s'))).toBe('#/auth/asem-complete?code=c&state=s');
  for (const bad of ['https://evil.example/#/liff/link', '//evil.example#/liff/link', '/path#/liff/link',
    '#/other', '#/liff/reserve?x=<script>', '#/liff/reserve?ticket=' + 'a'.repeat(1100)]) {
    expect(hashRouteFromLiffState(q(bad))).toBeNull();
  }
  expect(hashRouteFromLiffState('')).toBeNull();
  expect(hashRouteFromLiffState('?other=1')).toBeNull();
});
