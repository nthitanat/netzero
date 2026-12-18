const { createLineMessagingClient } = require('./lineMessagingClient');

const TOKEN = 'channel-access-token-SECRET-123';
const text = (t) => ({ type: 'text', text: t });
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
const make = (fetchImpl) => createLineMessagingClient({ accessToken: TOKEN, fetchImpl });

describe('lineMessagingClient.reply', () => {
  test('reply returns sent message ids', async () => {
    const fetchImpl = jest.fn(async () =>
      json({
        sentMessages: [
          { id: '111', quoteToken: 'q1' },
          { id: '222', quoteToken: 'q2' }
        ]
      })
    );
    const messages = [text('a'), text('b')];
    await expect(make(fetchImpl).reply({ replyToken: 'rt', messages })).resolves.toEqual({
      sentMessageIds: ['111', '222']
    });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.line.me/v2/bot/message/reply');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers.Authorization).toBe('Bearer ' + TOKEN);
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ replyToken: 'rt', messages });
  });

  test('tolerates {} and a missing or non-JSON body as no sent messages', async () => {
    await expect(
      make(async () => json({})).reply({ replyToken: 'rt', messages: [text('a')] })
    ).resolves.toEqual({ sentMessageIds: [] });
    await expect(
      make(async () => new Response('', { status: 200 })).reply({
        replyToken: 'rt',
        messages: [text('a')]
      })
    ).resolves.toEqual({ sentMessageIds: [] });
  });

  test('a malformed sentMessages is PROVIDER_UNAVAILABLE', async () => {
    const send = (body) =>
      make(async () => json(body)).reply({ replyToken: 'rt', messages: [text('a')] });
    await expect(send({ sentMessages: 'x' })).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE'
    });
    await expect(send({ sentMessages: [{ id: 5 }] })).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE'
    });
    await expect(send({ sentMessages: [null] })).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE'
    });
  });

  test.each([
    ['empty token', { replyToken: '', messages: [text('a')] }],
    ['non-string token', { replyToken: 5, messages: [text('a')] }],
    ['no messages', { replyToken: 'rt', messages: [] }],
    ['six messages', { replyToken: 'rt', messages: Array.from({ length: 6 }, () => text('a')) }],
    ['messages not an array', { replyToken: 'rt', messages: text('a') }],
    ['message not an object', { replyToken: 'rt', messages: ['a'] }]
  ])('reply rejects %s with VALIDATION before any fetch', async (label, args) => {
    const fetchImpl = jest.fn();
    await expect(make(fetchImpl).reply(args)).rejects.toMatchObject({
      code: 'VALIDATION',
      statusCode: 400
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('accepts exactly five messages', async () => {
    const messages = Array.from({ length: 5 }, () => text('a'));
    await expect(make(async () => json({})).reply({ replyToken: 'rt', messages })).resolves.toEqual(
      { sentMessageIds: [] }
    );
  });

  test('error statuses map as the shared helper does', async () => {
    const args = { replyToken: 'rt', messages: [text('a')] };
    await expect(
      make(async () => json({ message: 'Invalid reply token' }, 400)).reply(args)
    ).rejects.toMatchObject({ code: 'INVALID_GRANT' });
    await expect(
      make(async () => new Response('', { status: 429 })).reply(args)
    ).rejects.toMatchObject({ code: 'AUTH_OVERLOADED' });
    await expect(
      make(async () => new Response('', { status: 500 })).reply(args)
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });
});

describe('lineMessagingClient.push', () => {
  test('posts to the push endpoint and returns nothing', async () => {
    const fetchImpl = jest.fn(async () => json({}));
    await expect(make(fetchImpl).push({ to: 'Cgroup', messages: [text('hi')] })).resolves.toBe(
      undefined
    );
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.line.me/v2/bot/message/push');
    expect(init.redirect).toBe('error');
    expect(init.headers.Authorization).toBe('Bearer ' + TOKEN);
    expect(JSON.parse(init.body)).toEqual({ to: 'Cgroup', messages: [text('hi')] });
  });

  test('accepts an empty non-JSON success body', async () => {
    await expect(
      make(async () => new Response(null, { status: 200 })).push({
        to: 'U1',
        messages: [text('hi')]
      })
    ).resolves.toBe(undefined);
  });

  test.each([
    ['empty to', { to: '', messages: [text('a')] }],
    ['non-string to', { to: 7, messages: [text('a')] }],
    ['no messages', { to: 'U1', messages: [] }],
    ['six messages', { to: 'U1', messages: Array.from({ length: 6 }, () => text('a')) }]
  ])('push rejects %s with VALIDATION before any fetch', async (label, args) => {
    const fetchImpl = jest.fn();
    await expect(make(fetchImpl).push(args)).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('provider failures are typed', async () => {
    await expect(
      make(async () => new Response('', { status: 503 })).push({ to: 'U1', messages: [text('a')] })
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });
});

describe('lineMessagingClient.startLoading', () => {
  test('posts chatId and loadingSeconds', async () => {
    const fetchImpl = jest.fn(async () => json({}, 202));
    await expect(make(fetchImpl).startLoading({ chatId: 'U1', seconds: 20 })).resolves.toBe(
      undefined
    );
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.line.me/v2/bot/chat/loading/start');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body)).toEqual({ chatId: 'U1', loadingSeconds: 20 });
  });

  test.each([
    ['empty chat id', { chatId: '', seconds: 5 }],
    ['zero seconds', { chatId: 'U1', seconds: 0 }],
    ['not a multiple of five', { chatId: 'U1', seconds: 7 }],
    ['over sixty', { chatId: 'U1', seconds: 65 }],
    ['fractional', { chatId: 'U1', seconds: 7.5 }],
    ['string', { chatId: 'U1', seconds: '10' }]
  ])('startLoading rejects %s with VALIDATION before any fetch', async (label, args) => {
    const fetchImpl = jest.fn();
    await expect(make(fetchImpl).startLoading(args)).rejects.toMatchObject({
      code: 'VALIDATION'
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test.each([[5], [60]])('accepts the boundary %i seconds', async (seconds) => {
    await expect(make(async () => json({})).startLoading({ chatId: 'U1', seconds })).resolves.toBe(
      undefined
    );
  });
});

describe('lineMessagingClient secrets', () => {
  test('the access token never appears in an error message', async () => {
    const calls = [
      (c) => c.reply({ replyToken: 'rt', messages: [text('a')] }),
      (c) => c.push({ to: 'U1', messages: [text('a')] }),
      (c) => c.startLoading({ chatId: 'U1', seconds: 5 })
    ];
    const failures = [
      async () => {
        throw new Error('socket hang up while sending Bearer ' + TOKEN);
      },
      async () => new Response('echo ' + TOKEN, { status: 401 }),
      async () => new Response('echo ' + TOKEN, { status: 500 }),
      async () => new Response('echo ' + TOKEN, { status: 429 }),
      async () =>
        new Response('{"echo":"' + TOKEN + '"', {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
    ];
    for (const run of calls) {
      for (const fetchImpl of failures) {
        const error = await run(make(fetchImpl)).catch((e) => e);
        expect(error).toBeInstanceOf(Error);
        expect(error.message).not.toContain(TOKEN);
        expect(error.message).not.toMatch(/socket hang up|echo/);
        expect(String(error.stack).split('\n')[0]).not.toContain(TOKEN);
      }
    }
  });

  test('the factory requires an access token', () => {
    expect(() => createLineMessagingClient({ accessToken: '' })).toThrow();
    expect(() => createLineMessagingClient({})).toThrow();
  });
});
