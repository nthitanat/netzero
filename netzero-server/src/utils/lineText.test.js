const { capText, capUnits, stripLinks, conversationKey } = require('./lineText');

describe('capText', () => {
  test('text is capped by code points with an ellipsis', () => {
    expect(capText('abcdef', 3)).toBe('ab…');
    expect(capText('abc', 3)).toBe('abc');
    expect(capText('😀😀😀😀', 3)).toBe('😀😀…');
    expect(capText('abc', 0)).toBe('');
  });

  test('the result never exceeds the cap, ellipsis included', () => {
    for (const n of [1, 2, 40, 1000]) {
      expect([...capText('x'.repeat(5000), n)].length).toBeLessThanOrEqual(n);
    }
    expect([...capText('x'.repeat(5000))]).toHaveLength(1000);
  });

  test('capUnits counts UTF-16 units and never splits a pair', () => {
    for (const n of [1, 2, 3, 10, 400]) {
      for (const text of ['😀'.repeat(300), 'a😀'.repeat(300), 'x'.repeat(900)]) {
        const out = capUnits(text, n);
        expect(out.length).toBeLessThanOrEqual(n);
        expect(out).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
      }
    }
    expect(capUnits('abc', 3)).toBe('abc');
    expect(capUnits(undefined, 3)).toBe('');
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

  test('other schemes, protocol-relative and malformed links are removed', () => {
    for (const bad of [
      'line://ti/p/@evil',
      'mailto:x@evil.com',
      'tel:+66812345678',
      'ftp://evil.com/x',
      'javascript:alert(1)',
      'data:text/html;base64,AAAA',
      'custom-app+v1://open?x=1',
      '//evil.com/pay',
      'https:/evil.com',
      'https:evil.com',
      'https:\\\\evil.com',
      'see/www.evil.com'
    ]) {
      const out = stripLinks(`before ${bad} after`, allowed);
      expect(out).toContain('before');
      expect(out).toContain('after');
      expect(out).toContain('[link removed]');
      expect(out).not.toMatch(/evil|alert|66812345678|ti\/p|AAAA|open\?x/);
    }
    // an allowed host written with a malformed scheme is still removed
    expect(stripLinks('https:/netzero.example/a', allowed)).not.toContain('netzero.example');
  });

  test('bare domains LINE would auto-link are removed unless allowed', () => {
    expect(stripLinks('evil.com/pay', allowed)).not.toContain('evil.com');
    expect(stripLinks('Pay at EVIL.com now', allowed)).toBe('Pay at [link removed] now');
    expect(stripLinks('Pay at a.b.evil.co.th:8080/x?y=1.', allowed)).toBe('Pay at [link removed].');
    expect(stripLinks('ติดต่อ evil.com ได้เลย', allowed)).toBe('ติดต่อ [link removed] ได้เลย');
    expect(stripLinks('ติดต่อevil.com', allowed)).toBe('ติดต่อ[link removed]');
    expect(stripLinks('mail x@evil.com', allowed)).not.toContain('evil.com');
    expect(stripLinks('netzero.example/p/1 and NetZero.Example', allowed)).toBe(
      'netzero.example/p/1 and NetZero.Example'
    );
    expect(stripLinks('x.netzero.example', allowed)).toBe('[link removed]');
  });

  test('ordinary text is not mangled', () => {
    for (const ok of [
      'Price ฿1.50 per kg',
      '3.5kg of rice, i.e. fresh, e.g. today.',
      'Open 9.30-17.00 on Mon.',
      'Version 2.0.1 costs 1,200.50',
      'ราคา 120.50 บาท ขอบคุณค่ะ',
      'Done. Next item: rice',
      'Ratio 3:1 and note:x',
      'a/b and c//d'
    ]) {
      expect(stripLinks(ok, allowed)).toBe(ok);
    }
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
