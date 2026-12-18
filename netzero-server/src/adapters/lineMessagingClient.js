const { applicationError } = require('../errors/applicationError');
const { postProvider } = require('./providerHttp');

const BASE = 'https://api.line.me/v2/bot';
const TIMEOUT_MS = 5000;
const MAX_MESSAGES = 5;

function invalid() {
  return applicationError('VALIDATION', 'Invalid LINE request');
}

const nonEmpty = (value) => typeof value === 'string' && value !== '';

function assertMessages(messages) {
  if (
    !Array.isArray(messages) ||
    messages.length < 1 ||
    messages.length > MAX_MESSAGES ||
    messages.some((message) => message === null || typeof message !== 'object')
  ) {
    throw invalid();
  }
}

function createLineMessagingClient({ accessToken, fetchImpl = fetch }) {
  if (!nonEmpty(accessToken)) throw invalid();
  const headers = {
    Authorization: 'Bearer ' + accessToken,
    'Content-Type': 'application/json',
    Accept: 'application/json'
  };
  const send = (path, payload) =>
    postProvider({
      fetchImpl,
      url: BASE + path,
      headers,
      body: JSON.stringify(payload),
      timeoutMs: TIMEOUT_MS,
      optionalBody: true
    });

  async function reply({ replyToken, messages } = {}) {
    if (!nonEmpty(replyToken)) throw invalid();
    assertMessages(messages);
    const data = await send('/message/reply', { replyToken, messages });
    const sent = data.sentMessages ?? [];
    if (!Array.isArray(sent) || sent.some((item) => typeof item?.id !== 'string')) {
      throw applicationError('PROVIDER_UNAVAILABLE', 'The provider is unavailable');
    }
    return { sentMessageIds: sent.map((item) => item.id) };
  }

  async function push({ to, messages } = {}) {
    if (!nonEmpty(to)) throw invalid();
    assertMessages(messages);
    await send('/message/push', { to, messages });
  }

  async function startLoading({ chatId, seconds } = {}) {
    if (!nonEmpty(chatId)) throw invalid();
    if (!Number.isInteger(seconds) || seconds < 5 || seconds > 60 || seconds % 5 !== 0) {
      throw invalid();
    }
    await send('/chat/loading/start', { chatId, loadingSeconds: seconds });
  }

  return { reply, push, startLoading };
}

module.exports = { createLineMessagingClient };
