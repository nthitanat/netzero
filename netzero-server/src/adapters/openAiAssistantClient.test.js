// Every test here uses a fake fetch: no request ever leaves the process.
const KEY = 'sk-test-FAKE-KEY-0123456789abcdef';
const ENV_BEFORE = JSON.stringify(process.env);
const { createOpenAiAssistantClient } = require('./openAiAssistantClient');

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
const usage = { input_tokens: 120, input_tokens_details: { cached_tokens: 64 }, output_tokens: 9 };
const response = (output) => ({
  id: 'resp_1',
  object: 'response',
  created_at: 0,
  status: 'completed',
  model: 'test-model',
  output,
  usage: { ...usage, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 129 }
});
const message = (text) =>
  response([
    {
      type: 'message',
      id: 'msg_1',
      status: 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text, annotations: [] }]
    }
  ]);
const functionCall = (name, args, callId = 'call_1') =>
  response([
    {
      type: 'function_call',
      id: 'fc_' + callId,
      call_id: callId,
      name,
      arguments: JSON.stringify(args),
      status: 'completed'
    }
  ]);
const scripted = (...bodies) => {
  const queue = [...bodies];
  return jest.fn(async () => {
    const next = queue.shift();
    if (typeof next === 'function') return next();
    return json(next);
  });
};
const schema = (properties = {}) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false
});
const searchTool = (execute) => ({
  name: 'search_products',
  description: 'Search products.',
  parameters: schema({ text: { type: 'string' } }),
  execute
});
const detailTool = (execute) => ({
  name: 'get_product',
  description: 'Read one product.',
  parameters: schema({ productId: { type: 'integer' } }),
  execute
});
const make = (fetchImpl, options = {}) =>
  createOpenAiAssistantClient({ apiKey: KEY, model: 'test-model', fetchImpl, ...options });
const input = [{ role: 'user', content: 'hello' }];
const hang = (url, init) =>
  new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  });

describe('openAiAssistantClient', () => {
  test('a text reply returns the output and the token counts', async () => {
    const fetchImpl = scripted(message('Hello there'));
    const result = await make(fetchImpl).run({ instructions: 'Be brief.', tools: [], input });
    expect(result).toEqual({
      finalOutput: 'Hello there',
      toolCall: null,
      usage: { inputTokens: 120, cachedInputTokens: 64, outputTokens: 9 }
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe('https://api.openai.com/v1/responses');
    expect(init.redirect).toBe('error');
    const headers = new Headers(init.headers);
    expect(headers.get('authorization')).toBe('Bearer ' + KEY);
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      model: 'test-model',
      instructions: 'Be brief.',
      store: false,
      max_output_tokens: 300
    });
  });

  test('tools are sent strict, in the given order', async () => {
    const fetchImpl = scripted(message('ok'));
    const tools = [searchTool(jest.fn()), detailTool(jest.fn())];
    await make(fetchImpl).run({ instructions: 'x', tools, input });
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.tools.map((t) => [t.name, t.strict])).toEqual([
      ['search_products', true],
      ['get_product', true]
    ]);
    expect(body.tools[0].parameters).toEqual(schema({ text: { type: 'string' } }));
  });

  test('a tool that ends the turn stops the run after one model call', async () => {
    const fetchImpl = scripted(functionCall('search_products', { text: 'rice' }));
    const execute = jest.fn(async () => ({ output: 'shown', endTurn: true }));
    const result = await make(fetchImpl).run({
      instructions: 'x',
      tools: [searchTool(execute)],
      input
    });
    expect(execute).toHaveBeenCalledWith({ text: 'rice' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.toolCall).toEqual({ name: 'search_products' });
    expect(result.usage).toEqual({ inputTokens: 120, cachedInputTokens: 64, outputTokens: 9 });
  });

  test('a tool that does not end the turn feeds its output back to the model', async () => {
    const fetchImpl = scripted(
      functionCall('get_product', { productId: 4 }),
      message('It is rice')
    );
    const execute = jest.fn(async () => ({ output: '{"name":"Rice"}', endTurn: false }));
    const result = await make(fetchImpl).run({
      instructions: 'x',
      tools: [detailTool(execute)],
      input
    });
    expect(result.finalOutput).toBe('It is rice');
    expect(result.toolCall).toBeNull();
    expect(result.usage).toEqual({ inputTokens: 240, cachedInputTokens: 128, outputTokens: 18 });
    const second = JSON.parse(fetchImpl.mock.calls[1][1].body);
    expect(JSON.stringify(second.input)).toContain('{\\"name\\":\\"Rice\\"}');
  });

  test('at most 3 model calls per run', async () => {
    const loop = () => json(functionCall('get_product', { productId: 4 }));
    const fetchImpl = scripted(loop, loop, loop, loop, loop);
    const execute = jest.fn(async () => ({ output: 'x', endTurn: false }));
    await expect(
      make(fetchImpl).run({ instructions: 'x', tools: [detailTool(execute)], input, maxTurns: 9 })
    ).rejects.toMatchObject({ code: 'EXTERNAL' });
    expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(3);
  });

  test('adapter timeout gives PROVIDER_UNAVAILABLE', async () => {
    const fetchImpl = jest.fn(hang);
    const error = await make(fetchImpl, { timeoutMs: 30 })
      .run({ instructions: 'x', tools: [], input })
      .catch((e) => e);
    expect(error.code).toBe('PROVIDER_UNAVAILABLE');
    expect(error.statusCode).toBe(503);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('the caller signal aborts the run with PROVIDER_UNAVAILABLE', async () => {
    const fetchImpl = jest.fn(hang);
    const controller = new AbortController();
    const running = make(fetchImpl).run({
      instructions: 'x',
      tools: [],
      input,
      signal: controller.signal
    });
    setTimeout(() => controller.abort(new Error('cutoff')), 10);
    await expect(running).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });

  test('an already aborted signal makes no request', async () => {
    const fetchImpl = jest.fn(hang);
    await expect(
      make(fetchImpl).run({ instructions: 'x', tools: [], input, signal: AbortSignal.abort() })
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test.each([
    [429, 'AUTH_OVERLOADED'],
    [500, 'PROVIDER_UNAVAILABLE'],
    [503, 'PROVIDER_UNAVAILABLE'],
    [400, 'PROVIDER_UNAVAILABLE'],
    [401, 'PROVIDER_UNAVAILABLE'],
    [403, 'PROVIDER_UNAVAILABLE']
  ])('HTTP %i maps to %s with no retry', async (status, code) => {
    const fetchImpl = jest.fn(async () =>
      json({ error: { message: 'bad ' + KEY, type: 'x', code: 'x' } }, status)
    );
    const error = await make(fetchImpl)
      .run({ instructions: 'x', tools: [], input })
      .catch((e) => e);
    expect(error.code).toBe(code);
    expect(error.message).not.toContain(KEY);
    expect(error.cause).toBeDefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('a network failure maps to PROVIDER_UNAVAILABLE', async () => {
    const fetchImpl = jest.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(
      make(fetchImpl).run({ instructions: 'x', tools: [], input })
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('a response over 64 KB is refused', async () => {
    const fetchImpl = jest.fn(async () => json(message('x'.repeat(70 * 1024))));
    await expect(
      make(fetchImpl).run({ instructions: 'x', tools: [], input })
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });

  test('a tool failure is rethrown as itself, not as a provider failure', async () => {
    const fetchImpl = scripted(functionCall('get_product', { productId: 4 }), message('x'));
    const failure = Object.assign(new Error('db'), { code: 'SERVICE_BUSY' });
    const execute = jest.fn(async () => {
      throw failure;
    });
    const error = await make(fetchImpl)
      .run({ instructions: 'x', tools: [detailTool(execute)], input })
      .catch((e) => e);
    expect(error).toBe(failure);
  });

  test('history roles are passed as user and assistant messages', async () => {
    const fetchImpl = scripted(message('ok'));
    await make(fetchImpl).run({
      instructions: 'x',
      tools: [],
      input: [
        { role: 'user', content: 'rice?' },
        { role: 'assistant', content: 'Which rice?' },
        { role: 'user', content: 'brown' }
      ]
    });
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.input.map((item) => item.role)).toEqual(['user', 'assistant', 'user']);
    expect(JSON.stringify(body.input)).toContain('Which rice?');
  });

  test('refuses a missing key or model', () => {
    expect(() => createOpenAiAssistantClient({ apiKey: '', model: 'm' })).toThrow();
    expect(() => createOpenAiAssistantClient({ apiKey: KEY, model: '' })).toThrow();
  });

  test('api key is not in process.env after construction', async () => {
    const fetchImpl = scripted(message('ok'));
    const client = make(fetchImpl);
    expect(JSON.stringify(process.env)).toBe(ENV_BEFORE);
    await client.run({ instructions: 'x', tools: [], input });
    expect(JSON.stringify(process.env)).toBe(ENV_BEFORE);
    expect(Object.values(process.env)).not.toContain(KEY);
    expect(JSON.stringify(client)).not.toContain(KEY);
  });
  test('inherited OPENAI_* settings change neither the host nor the logging', async () => {
    const names = {
      OPENAI_BASE_URL: 'https://evil.example/v1',
      OPENAI_ORG_ID: 'org-inherited',
      OPENAI_PROJECT_ID: 'proj-inherited',
      OPENAI_LOG: 'debug'
    };
    const saved = Object.fromEntries(Object.keys(names).map((name) => [name, process.env[name]]));
    const spies = ['log', 'info', 'warn', 'error', 'debug'].map((level) =>
      jest.spyOn(console, level).mockImplementation(() => {})
    );
    Object.assign(process.env, names);
    try {
      const fetchImpl = scripted(message('ok'));
      await make(fetchImpl).run({ instructions: 'x', tools: [], input });
      const [url, init] = fetchImpl.mock.calls[0];
      expect(String(url)).toBe('https://api.openai.com/v1/responses');
      const headers = new Headers(init.headers);
      expect(headers.get('openai-organization')).toBeNull();
      expect(headers.get('openai-project')).toBeNull();
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      spies.forEach((spy) => spy.mockRestore());
    }
  });
});
