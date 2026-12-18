const { applicationError } = require('../errors/applicationError');

// The OpenAI adapter for the LINE assistant (design 7.3). Provider I/O stays here: the key goes to
// this client's own OpenAI instance (never process.env or a process-wide default client), every
// call has a 20 s timeout and no retries, responses are capped at 64 KB, and tracing is off.
const TIMEOUT_MS = 20000;
const MAX_TURNS = 3;
const MAX_OUTPUT_TOKENS = 300;
const MAX_RESPONSE_BYTES = 64 * 1024;
const AGENT_NAME = 'NetZero assistant';
// Fixed here so no inherited OPENAI_* variable (base URL, organization, project, admin key,
// webhook secret, log level) can change where the key goes or what is logged.
const BASE_URL = 'https://api.openai.com/v1';
const SILENT = Object.freeze({ error() {}, warn() {}, info() {}, debug() {} });

function unavailable(cause) {
  return applicationError('PROVIDER_UNAVAILABLE', 'The provider is unavailable', { cause });
}

// The provider's own errors carry an HTTP status. 429 is overload; every other refusal (a bad
// key, a bad request, a 5xx) and every timeout, abort or network error is an outage for us, so
// the breaker can open on it. The original stays only as `cause`.
function mapFailure(error) {
  let status;
  for (let current = error, depth = 0; current && depth < 5; depth += 1) {
    if (Number.isSafeInteger(current.status)) {
      status = current.status;
      break;
    }
    current = current.cause ?? current.error;
  }
  if (status === 429) {
    return applicationError('AUTH_OVERLOADED', 'The provider is busy', { cause: error });
  }
  if (status !== undefined) return unavailable(error);
  const name = String(error?.name || error?.constructor?.name || '');
  if (name === 'MaxTurnsExceededError' || name === 'ModelBehaviorError') {
    // The model misbehaved; the provider itself answered, so this is not an outage.
    return applicationError('EXTERNAL', 'The assistant could not answer', { cause: error });
  }
  return unavailable(error);
}

async function readCapped(response) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw unavailable();
  }
  if (!response.body) return new Uint8Array(0);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES) throw unavailable();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Wraps fetch: no redirects, and the body is read whole under the 64 KB cap before the SDK sees it.
function boundedFetch(fetchImpl) {
  return async function fetchBounded(url, init = {}) {
    // Defence in depth: the key is only ever sent to the fixed OpenAI API origin.
    if (!String(url instanceof Request ? url.url : url).startsWith(BASE_URL + '/')) {
      throw unavailable();
    }
    const response = await fetchImpl(url, { ...init, redirect: 'error' });
    const body = await readCapped(response);
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers
    });
  };
}

function toInputItem({ role, content }) {
  if (role === 'assistant') {
    return { role, status: 'completed', content: [{ type: 'output_text', text: content }] };
  }
  return { role: 'user', content };
}

function sumUsage(responses) {
  const total = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
  for (const { usage } of Array.isArray(responses) ? responses : []) {
    if (!usage) continue;
    total.inputTokens += count(usage.inputTokens);
    total.outputTokens += count(usage.outputTokens);
    const details = [usage.inputTokensDetails].flat();
    for (const detail of details) total.cachedInputTokens += count(detail?.cached_tokens);
  }
  return total;
}

// `tools`: [{ name, description, parameters (strict JSON schema), execute(args) }], where execute
// resolves to { output: string, endTurn: boolean }. A tool that returns endTurn: true ends the
// run at once (stop-at-tool) and is reported as `toolCall`. A tool that throws fails the run with
// its own error.
function createOpenAiAssistantClient({ apiKey, model, fetchImpl = fetch, timeoutMs = TIMEOUT_MS }) {
  if (typeof apiKey !== 'string' || !apiKey) throw new Error('OpenAI key is missing');
  if (typeof model !== 'string' || !model) throw new Error('OpenAI model is missing');
  // Loaded here, not at the top: the SDK adds process listeners and a large dependency tree, so
  // it loads only when the LINE feature builds its client (initLineRuntime), never at API start.
  const { Agent, Runner, OpenAIProvider, tool } = require('@openai/agents');
  const OpenAI = require('openai');
  const runner = new Runner({
    modelProvider: new OpenAIProvider({
      openAIClient: new OpenAI({
        apiKey,
        baseURL: BASE_URL,
        organization: null,
        project: null,
        adminAPIKey: null,
        webhookSecret: null,
        logLevel: 'off',
        logger: SILENT,
        maxRetries: 0,
        timeout: timeoutMs,
        fetch: boundedFetch(fetchImpl)
      }),
      useResponses: true
    }),
    tracingDisabled: true,
    traceIncludeSensitiveData: false
  });

  async function run({ instructions, tools = [], input = [], signal, maxTurns = MAX_TURNS }) {
    const turn = { ended: null, output: '', failure: null };
    const agentTools = tools.map((definition) =>
      tool({
        name: definition.name,
        description: definition.description,
        parameters: definition.parameters,
        strict: true,
        errorFunction: null,
        async execute(args) {
          try {
            const { output, endTurn } = await definition.execute(args);
            if (endTurn && !turn.ended) {
              turn.ended = definition.name;
              turn.output = String(output ?? '');
            }
            return String(output ?? '');
          } catch (error) {
            turn.failure = turn.failure || error;
            throw error;
          }
        }
      })
    );
    const agent = new Agent({
      name: AGENT_NAME,
      instructions,
      model,
      tools: agentTools,
      toolUseBehavior: () =>
        turn.ended
          ? { isFinalOutput: true, isInterrupted: undefined, finalOutput: turn.output }
          : { isFinalOutput: false, isInterrupted: undefined },
      modelSettings: { store: false, maxTokens: MAX_OUTPUT_TOKENS }
    });
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let result;
    try {
      combined.throwIfAborted();
      result = await runner.run(agent, input.map(toInputItem), {
        signal: combined,
        maxTurns: Math.min(MAX_TURNS, Math.max(1, maxTurns))
      });
    } catch (error) {
      if (turn.failure) throw turn.failure;
      throw mapFailure(error);
    }
    if (turn.failure) throw turn.failure;
    return {
      finalOutput: typeof result.finalOutput === 'string' ? result.finalOutput : '',
      toolCall: turn.ended ? { name: turn.ended } : null,
      usage: sumUsage(result.rawResponses)
    };
  }

  return Object.freeze({ run });
}

module.exports = { createOpenAiAssistantClient };
