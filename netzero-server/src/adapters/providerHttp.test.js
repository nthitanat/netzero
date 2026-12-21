const { postProvider } = require('./providerHttp');

const URL_OK = 'https://provider.example/api';
const json = (body, init = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    ...init
  });
const call = (fetchImpl, extra = {}) =>
  postProvider({
    fetchImpl,
    url: URL_OK,
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    timeoutMs: 1000,
    ...extra
  });

describe('postProvider', () => {
  test('posts with redirect error, an abort signal and returns parsed JSON', async () => {
    const fetchImpl = jest.fn(async () => json({ ok: 1 }));
    await expect(call(fetchImpl)).resolves.toEqual({ ok: 1 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(URL_OK);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(init.body).toBe('{}');
  });

  test('refuses a non-HTTPS url before any fetch', async () => {
    const fetchImpl = jest.fn();
    await expect(call(fetchImpl, { url: 'http://provider.example/api' })).rejects.toMatchObject({
      code: 'VALIDATION'
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test.each([
    [400, 'INVALID_GRANT'],
    [401, 'INVALID_GRANT'],
    [403, 'INVALID_GRANT'],
    [429, 'AUTH_OVERLOADED'],
    [404, 'PROVIDER_UNAVAILABLE'],
    [500, 'PROVIDER_UNAVAILABLE'],
    [503, 'PROVIDER_UNAVAILABLE']
  ])('status %i maps to %s without leaking the body', async (status, code) => {
    const fetchImpl = async () => new Response('secret-provider-body', { status });
    const error = await call(fetchImpl).catch((e) => e);
    expect(error.code).toBe(code);
    expect(error.message).not.toMatch(/secret-provider-body/);
    expect(error.cause).toBeDefined();
    expect(String(error.cause.message)).not.toMatch(/secret-provider-body/);
  });

  test('a network failure maps to PROVIDER_UNAVAILABLE and keeps the cause only as cause', async () => {
    const original = new Error('connect ECONNRESET token-abc');
    const error = await call(async () => {
      throw original;
    }).catch((e) => e);
    expect(error.code).toBe('PROVIDER_UNAVAILABLE');
    expect(error.cause).toBe(original);
    expect(error.message).not.toMatch(/token-abc|ECONNRESET/);
  });

  test('a timeout maps to PROVIDER_UNAVAILABLE', async () => {
    const fetchImpl = (url, { signal }) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      });
    const error = await call(fetchImpl, { timeoutMs: 20 }).catch((e) => e);
    expect(error.code).toBe('PROVIDER_UNAVAILABLE');
    expect(error.cause.name).toBe('TimeoutError');
  });

  test('an oversized body maps to PROVIDER_UNAVAILABLE', async () => {
    const big = JSON.stringify({ pad: 'x'.repeat(70000) });
    const fetchImpl = async () =>
      new Response(big, { status: 200, headers: { 'Content-Type': 'application/json' } });
    await expect(call(fetchImpl)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });

  test('maxBytes is configurable', async () => {
    const fetchImpl = async () => json({ pad: 'x'.repeat(200) });
    await expect(call(fetchImpl, { maxBytes: 100 })).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE'
    });
  });

  test('a non-JSON content type or malformed JSON maps to PROVIDER_UNAVAILABLE', async () => {
    const html = async () =>
      new Response('{}', { status: 200, headers: { 'Content-Type': 'text/html' } });
    const bad = async () =>
      new Response('{nope', { status: 200, headers: { 'Content-Type': 'application/json' } });
    await expect(call(html)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    await expect(call(bad)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });

  test('a JSON body that is not an object maps to PROVIDER_UNAVAILABLE', async () => {
    await expect(call(async () => json([1]))).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE'
    });
    await expect(call(async () => json(null))).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE'
    });
  });

  describe('with optionalBody', () => {
    test('a non-JSON or empty success body returns an empty object', async () => {
      const text = async () => new Response('OK', { status: 200 });
      const empty = async () =>
        new Response('', { status: 200, headers: { 'Content-Type': 'application/json' } });
      await expect(call(text, { optionalBody: true })).resolves.toEqual({});
      await expect(call(empty, { optionalBody: true })).resolves.toEqual({});
    });

    test('a JSON body is still parsed and bounded', async () => {
      await expect(call(async () => json({ a: 1 }), { optionalBody: true })).resolves.toEqual({
        a: 1
      });
      const big = async () => json({ pad: 'x'.repeat(200) });
      await expect(call(big, { optionalBody: true, maxBytes: 100 })).rejects.toMatchObject({
        code: 'PROVIDER_UNAVAILABLE'
      });
    });

    test('error statuses still map the same way', async () => {
      await expect(
        call(async () => new Response('', { status: 429 }), { optionalBody: true })
      ).rejects.toMatchObject({ code: 'AUTH_OVERLOADED' });
    });
  });

  test('refuses invalid timeout settings before any fetch', async () => {
    const fetchImpl = jest.fn();
    await expect(call(fetchImpl, { timeoutMs: 0 })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(call(fetchImpl, { maxBytes: -1 })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
