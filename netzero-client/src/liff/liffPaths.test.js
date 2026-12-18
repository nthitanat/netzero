import { isUndoId, safeNext } from './liffPaths';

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
