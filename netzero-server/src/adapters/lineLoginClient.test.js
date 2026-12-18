const { createLineLoginClient } = require('./lineLoginClient');

const CHANNEL = '1234567890';
const NOW = 1_800_000_000;
const SUB = 'U' + '0123456789abcdef'.repeat(2);
const valid = (over = {}) => ({
  iss: 'https://access.line.me',
  sub: SUB,
  aud: CHANNEL,
  exp: NOW + 3000,
  iat: NOW - 60,
  name: 'Somchai',
  ...over
});
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
const make = (fetchImpl) =>
  createLineLoginClient({ channelId: CHANNEL, fetchImpl, clock: () => NOW * 1000 });

describe('lineLoginClient.verifyIdToken', () => {
  test('verify accepts a valid response and returns the LINE id', async () => {
    const fetchImpl = jest.fn(async () => json(valid()));
    await expect(make(fetchImpl).verifyIdToken('the-token')).resolves.toEqual({
      lineUserId: SUB,
      displayName: 'Somchai',
      issuedAt: NOW - 60,
      expiresAt: NOW + 3000
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.line.me/oauth2/v2.1/verify');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    const form = new URLSearchParams(init.body);
    expect(form.get('id_token')).toBe('the-token');
    expect(form.get('client_id')).toBe(CHANNEL);
    expect([...form.keys()].sort()).toEqual(['client_id', 'id_token']);
  });

  test('form-encodes tokens containing reserved characters', async () => {
    const fetchImpl = jest.fn(async () => json(valid()));
    await make(fetchImpl).verifyIdToken('a.b&c=d+e');
    expect(new URLSearchParams(fetchImpl.mock.calls[0][1].body).get('id_token')).toBe('a.b&c=d+e');
  });

  test('a missing or oversized name falls back to an empty string', async () => {
    const noName = valid();
    delete noName.name;
    await expect(make(async () => json(noName)).verifyIdToken('t')).resolves.toMatchObject({
      displayName: ''
    });
    await expect(
      make(async () => json(valid({ name: 'x'.repeat(101) }))).verifyIdToken('t')
    ).resolves.toMatchObject({ displayName: '' });
    await expect(
      make(async () => json(valid({ name: 42 }))).verifyIdToken('t')
    ).resolves.toMatchObject({ displayName: '' });
  });

  test.each([
    ['wrong audience', { aud: '999' }],
    ['numeric audience', { aud: 1234567890 }],
    ['wrong issuer', { iss: 'https://evil.example' }],
    ['expired', { exp: NOW }],
    ['missing expiry', { exp: undefined }],
    ['non-integer expiry', { exp: 'soon' }],
    ['missing issued-at', { iat: undefined }],
    ['non-integer issued-at', { iat: 1.5 }],
    ['uppercase subject', { sub: 'U' + 'ABCDEF0123456789'.repeat(2) }],
    ['short subject', { sub: 'U123' }],
    ['no U prefix', { sub: 'u' + '0123456789abcdef'.repeat(2) }],
    ['missing subject', { sub: undefined }]
  ])('verify refuses %s as PROVIDER_UNAVAILABLE', async (label, over) => {
    const error = await make(async () => json(valid(over)))
      .verifyIdToken('t')
      .catch((e) => e);
    expect(error.code).toBe('PROVIDER_UNAVAILABLE');
  });

  test('a 400 maps to INVALID_GRANT', async () => {
    const error = await make(async () => json({ error: 'invalid_request' }, 400))
      .verifyIdToken('t')
      .catch((e) => e);
    expect(error.code).toBe('INVALID_GRANT');
    expect(error.statusCode).toBe(401);
  });

  test('429 maps to AUTH_OVERLOADED', async () => {
    await expect(
      make(async () => new Response('', { status: 429 })).verifyIdToken('t')
    ).rejects.toMatchObject({ code: 'AUTH_OVERLOADED' });
  });

  test('timeout maps to PROVIDER_UNAVAILABLE', async () => {
    const timeout = new DOMException('The operation timed out', 'TimeoutError');
    await expect(
      make(async () => {
        throw timeout;
      }).verifyIdToken('t')
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE', cause: timeout });
  });

  test('oversized body maps to PROVIDER_UNAVAILABLE', async () => {
    const big = async () =>
      new Response(JSON.stringify({ pad: 'x'.repeat(70000) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    await expect(make(big).verifyIdToken('t')).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE'
    });
  });

  test('redirects are refused and a timeout signal is sent', async () => {
    const fetchImpl = jest.fn(async () => json(valid()));
    await make(fetchImpl).verifyIdToken('t');
    const init = fetchImpl.mock.calls[0][1];
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  test.each([[undefined], [''], [42], ['x'.repeat(4097)]])(
    'invalid id token %p fails with VALIDATION before any fetch',
    async (idToken) => {
      const fetchImpl = jest.fn();
      await expect(make(fetchImpl).verifyIdToken(idToken)).rejects.toMatchObject({
        code: 'VALIDATION'
      });
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  );

  test('accepts an id token of exactly 4096 characters', async () => {
    await expect(
      make(async () => json(valid())).verifyIdToken('x'.repeat(4096))
    ).resolves.toMatchObject({ lineUserId: SUB });
  });

  test('the id token never appears in an error message', async () => {
    const token = 'eyJ.secret-id-token.sig';
    const leaky = async () => {
      throw new Error('failed for ' + token);
    };
    const error = await make(leaky)
      .verifyIdToken(token)
      .catch((e) => e);
    expect(error.code).toBe('PROVIDER_UNAVAILABLE');
    expect(error.message).not.toContain(token);
    expect(error.cause.message).toContain(token);
    const rejected = await make(async () => new Response(token, { status: 400 }))
      .verifyIdToken(token)
      .catch((e) => e);
    expect(rejected.message).not.toContain(token);
  });

  test('the factory requires a channel id', () => {
    expect(() => createLineLoginClient({ channelId: '' })).toThrow();
    expect(() => createLineLoginClient({})).toThrow();
  });
});
