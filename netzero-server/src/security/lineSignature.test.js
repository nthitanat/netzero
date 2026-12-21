const { createHmac } = require('node:crypto');
const { createLineSignatureVerifier } = require('./lineSignature');

const SECRET = '0123456789abcdef0123456789abcdef';
const BODY = Buffer.from('{"destination":"Uabc","events":[]}');
const sign = (body, secret = SECRET) => createHmac('sha256', secret).update(body).digest('base64');

test('valid signature over raw bytes is accepted', () => {
  const verify = createLineSignatureVerifier(SECRET);
  expect(verify(BODY, sign(BODY))).toBe(true);
});

test('one changed byte is refused', () => {
  const verify = createLineSignatureVerifier(SECRET);
  const changed = Buffer.from(BODY);
  changed[5] ^= 1;
  expect(verify(changed, sign(BODY))).toBe(false);
  expect(verify(BODY, sign(BODY, SECRET.replace('0', '1')))).toBe(false);
});

test('missing or wrong-length signature is refused without throwing', () => {
  const verify = createLineSignatureVerifier(SECRET);
  const good = sign(BODY);
  for (const header of [
    undefined,
    null,
    '',
    'abc',
    good.slice(0, -2),
    good + 'AA',
    Buffer.alloc(16).toString('base64'),
    Buffer.alloc(64).toString('base64'),
    '!'.repeat(good.length),
    good + ', ' + good,
    [good],
    42,
    { length: 44 }
  ]) {
    expect(() => verify(BODY, header)).not.toThrow();
    expect(verify(BODY, header)).toBe(false);
  }
});

test('a body that is not raw bytes is refused without throwing', () => {
  const verify = createLineSignatureVerifier(SECRET);
  for (const body of [undefined, null, {}, BODY.toString(), []]) {
    expect(verify(body, sign(BODY))).toBe(false);
  }
});

test('the verifier refuses to build without a secret, and never exposes it', () => {
  for (const secret of [undefined, null, '', 42]) {
    expect(() => createLineSignatureVerifier(secret)).toThrow();
  }
  const verify = createLineSignatureVerifier(SECRET);
  expect(Object.keys(verify)).toEqual([]);
  expect(String(verify)).not.toContain(SECRET);
});
