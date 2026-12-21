const { applicationError } = require('../errors/applicationError');

const JSON_TYPE = /^application\/json(?:;|$)/i;
const MESSAGES = Object.freeze({
  INVALID_GRANT: 'The provider rejected the request',
  AUTH_OVERLOADED: 'The provider is busy, try again later',
  PROVIDER_UNAVAILABLE: 'The provider is unavailable'
});

function failure(code, cause) {
  return applicationError(code, MESSAGES[code], { cause });
}

function codeForStatus(status) {
  if (status === 400 || status === 401 || status === 403) return 'INVALID_GRANT';
  if (status === 429) return 'AUTH_OVERLOADED';
  return 'PROVIDER_UNAVAILABLE';
}

async function readBounded(response, maxBytes) {
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Provider response exceeded the size limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size).toString('utf8');
}

async function discard(response) {
  try {
    await response.body?.cancel();
  } catch {
    // The body is already unusable; nothing more to release.
  }
}

async function parseBody(response, { maxBytes, optionalBody }) {
  const isJson = JSON_TYPE.test(response.headers.get('content-type') || '');
  if (!response.body || !isJson) {
    await discard(response);
    if (optionalBody) return {};
    throw new Error('Provider response was not JSON');
  }
  const text = await readBounded(response, maxBytes);
  if (optionalBody && text === '') return {};
  const parsed = JSON.parse(text);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Provider response was not a JSON object');
  }
  return parsed;
}

function assertSettings({ url, timeoutMs, maxBytes }) {
  let protocol = '';
  try {
    protocol = new URL(url).protocol;
  } catch {
    // Reported below with the same generic message.
  }
  if (protocol !== 'https:') throw applicationError('VALIDATION', 'Invalid provider request');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw applicationError('VALIDATION', 'Invalid provider request');
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw applicationError('VALIDATION', 'Invalid provider request');
  }
}

/**
 * POST to a fixed HTTPS provider URL and return its JSON object body.
 * `optionalBody` accepts a success response without a JSON body (returns {}).
 * Failures are typed (INVALID_GRANT, AUTH_OVERLOADED, PROVIDER_UNAVAILABLE) with
 * generic messages; the original error is kept only as `cause`.
 */
async function postProvider({
  fetchImpl,
  url,
  headers,
  body,
  timeoutMs,
  maxBytes = 65536,
  optionalBody = false
}) {
  assertSettings({ url, timeoutMs, maxBytes });
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers,
      body
    });
  } catch (error) {
    throw failure('PROVIDER_UNAVAILABLE', error);
  }
  if (!response.ok) {
    await discard(response);
    throw failure(
      codeForStatus(response.status),
      new Error('Provider responded with status ' + response.status)
    );
  }
  try {
    return await parseBody(response, { maxBytes, optionalBody });
  } catch (error) {
    await discard(response);
    throw failure('PROVIDER_UNAVAILABLE', error);
  }
}

module.exports = { postProvider };
