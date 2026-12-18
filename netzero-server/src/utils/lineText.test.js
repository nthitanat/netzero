const { capText, stripLinks, conversationKey } = require('./lineText');

describe('capText', () => {
  test('text is capped by code points with an ellipsis', () => {
    expect(capText('abcdef', 3)).toBe('abc…');
    expect(capText('abc', 3)).toBe('abc');
    expect(capText('😀😀😀😀', 2)).toBe('😀😀…');
    expect([...capText('x'.repeat(5000))]).toHaveLength(1001);
  });

  test('non-strings become empty text', () => {
    expect(capText(undefined)).toBe('');
    expect(capText(null)).toBe('');
  });
});

describe('stripLinks', () => {
  const allowed = ['netzero.example', 'liff.line.me'];

  test('links outside the allow-list are removed, allowed ones kept', () => {
    const text =
      'See https://netzero.example/p/1 and http://evil.example/x?a=1 or https://LIFF.line.me/abc.';
    const out = stripLinks(text, allowed);
    expect(out).toContain('https://netzero.example/p/1');
    expect(out).toContain('https://LIFF.line.me/abc');
    expect(out).not.toContain('evil.example');
  });

  test('host match is exact, so look-alike hosts are removed', () => {
    const out = stripLinks(
      'https://netzero.example.evil.test/a https://sub.netzero.example/b https://user@evil.test/c',
      allowed
    );
    expect(out).not.toMatch(/evil\.test/);
    expect(out).not.toContain('sub.netzero.example');
  });

  test('bare www links that are not allowed are neutralised', () => {
    const out = stripLinks('go to www.evil.example/page now', allowed);
    expect(out).not.toMatch(/www\.evil\.example/);
    expect(out).toContain('go to');
    expect(out).toContain('now');
    expect(stripLinks('visit www.netzero.example/x', ['www.netzero.example'])).toContain(
      'www.netzero.example/x'
    );
  });

  test('unparsable links and missing allow-lists remove every link', () => {
    expect(stripLinks('a https://[bad b', allowed)).not.toContain('https://');
    expect(stripLinks('https://netzero.example/a', undefined)).not.toContain('netzero.example');
    expect(stripLinks(undefined, allowed)).toBe('');
  });
});

describe('conversationKey', () => {
  test('group key includes the sender', () => {
    const a = conversationKey({ sourceType: 'group', groupId: 'G1', userId: 'U1' });
    const b = conversationKey({ sourceType: 'group', groupId: 'G1', userId: 'U2' });
    expect(a).toBe('line:group:G1:U1');
    expect(a).not.toBe(b);
  });

  test('private chats key on the user only', () => {
    expect(conversationKey({ sourceType: 'user', groupId: 'ignored', userId: 'U1' })).toBe(
      'line:user:U1'
    );
  });

  test('unknown source types and missing ids throw', () => {
    expect(() => conversationKey({ sourceType: 'bogus', userId: 'U1' })).toThrow(Error);
    expect(() => conversationKey({ sourceType: 'room', groupId: 'R1', userId: 'U1' })).toThrow(
      Error
    );
    expect(() => conversationKey({ sourceType: 'group', userId: 'U1' })).toThrow(Error);
    expect(() => conversationKey({ sourceType: 'user' })).toThrow(Error);
  });
});
