const {
  LINK_KINDS,
  validateLinkValue,
  defaultIsPublic,
  hasControlCharacters
} = require('./communityLinks');

const ok = (kind, value) => expect(validateLinkValue(kind, value)).toBeNull();
const bad = (kind, value) => expect(validateLinkValue(kind, value)).toEqual(expect.any(String));

test('the allow-list has every kind in the design', () => {
  expect([...LINK_KINDS].sort()).toEqual(
    [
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
    ].sort()
  );
});

test('web kinds require https without credentials', () => {
  for (const kind of ['website', 'facebook', 'instagram', 'youtube', 'tiktok', 'learn_more']) {
    ok(kind, 'https://example.com/page?a=1#x');
    bad(kind, 'http://example.com');
    bad(kind, 'example.com');
    bad(kind, 'javascript:alert(1)');
    bad(kind, 'https://user:pw@example.com');
    bad(kind, 'https://user@example.com');
    bad(kind, 'https://');
    bad(kind, 'https://exa mple.com');
    bad(kind, '//example.com');
  }
  bad('website', `https://example.com/${'a'.repeat(500)}`);
});

test('other accepts text, but a URL must be https', () => {
  ok('other', 'Ask at the village hall');
  ok('other', 'Note: ask at the hall');
  ok('other', 'https://example.com/x');
  bad('other', 'http://example.com');
  bad('other', 'javascript:alert(1)');
  bad('other', 'ftp://example.com');
  bad('other', 'https://user:pw@example.com');
  bad('other', '   ');
});

test('phone allows digits, spaces, plus, minus and parentheses, 6 to 20 characters', () => {
  ok('phone', '+66 2 123 4567');
  ok('phone', '(02) 123-4567');
  ok('phone', '081234');
  bad('phone', '12345');
  bad('phone', '1'.repeat(21));
  bad('phone', '081-234-abcd');
  bad('phone', '+++ ---  ()()');
  bad('phone', 'tel:0812345678');
});

test('email is a plain address', () => {
  ok('email', 'info@example.com');
  ok('email', 'first.last+tag@sub.example.co.th');
  bad('email', 'info');
  bad('email', 'info@example');
  bad('email', 'Name <info@example.com>');
  bad('email', 'a@b.com, c@d.com');
  bad('email', 'mailto:info@example.com');
  bad('email', 'info @example.com');
});

test('line is an id or an https URL', () => {
  for (const kind of ['line', 'line_oa']) {
    ok(kind, '@netzero');
    ok(kind, 'netzero.page_1');
    ok(kind, 'https://lin.ee/abcd');
    bad(kind, 'http://lin.ee/abcd');
    bad(kind, 'two words');
    bad(kind, 'javascript:alert(1)');
    bad(kind, 'https://user:pw@lin.ee/abcd');
  }
});

test('an unknown kind or a non-string value is refused', () => {
  bad('twitter', 'https://example.com');
  bad('website', 42);
  bad('website', undefined);
});

test('phone and email default private, the rest public', () => {
  expect(defaultIsPublic('phone')).toBe(false);
  expect(defaultIsPublic('email')).toBe(false);
  for (const kind of ['website', 'line', 'line_oa', 'learn_more', 'other', 'facebook']) {
    expect(defaultIsPublic(kind)).toBe(true);
  }
});

test('control characters hide no scheme: they are refused in every kind', () => {
  for (const value of [
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    '\u0001javascript:alert(1)',
    '\u007Fjavascript:alert(1)',
    'jav\rascript:alert(1)'
  ]) {
    for (const kind of LINK_KINDS) bad(kind, value);
  }
  bad('website', 'https://exam\tple.com');
  bad('phone', '081\t234 5678');
  bad('other', 'plain\u0000text');
});

test('a scheme behind leading whitespace is still a URL check', () => {
  bad('other', ' javascript:alert(1)');
  bad('other', '  javascript:alert(1)  ');
  ok('other', ' Ask at the hall ');
});

test('hasControlCharacters', () => {
  expect(hasControlCharacters('a\tb')).toBe(true);
  expect(hasControlCharacters('\u0000')).toBe(true);
  expect(hasControlCharacters('ปกติ')).toBe(false);
  expect(hasControlCharacters(undefined)).toBe(false);
});
