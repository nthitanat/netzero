const { applicationError } = require('../errors/applicationError');
const { postProvider } = require('./providerHttp');

const VERIFY_URL = 'https://api.line.me/oauth2/v2.1/verify';
const ISSUER = 'https://access.line.me';
const SUBJECT = /^U[0-9a-f]{32}$/;
const MAX_ID_TOKEN = 4096;
const MAX_NAME = 100;
const TIMEOUT_MS = 5000;

function invalid() {
  return applicationError('VALIDATION', 'Invalid LINE request');
}

function createLineLoginClient({ channelId, fetchImpl = fetch, clock = Date.now }) {
  if (typeof channelId !== 'string' || channelId === '') throw invalid();

  async function verifyIdToken(idToken) {
    if (typeof idToken !== 'string' || idToken === '' || idToken.length > MAX_ID_TOKEN) {
      throw invalid();
    }
    const data = await postProvider({
      fetchImpl,
      url: VERIFY_URL,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ id_token: idToken, client_id: channelId }).toString(),
      timeoutMs: TIMEOUT_MS
    });
    const now = Math.floor(clock() / 1000);
    if (
      data.iss !== ISSUER ||
      data.aud !== channelId ||
      !Number.isSafeInteger(data.exp) ||
      data.exp <= now ||
      !Number.isSafeInteger(data.iat) ||
      typeof data.sub !== 'string' ||
      !SUBJECT.test(data.sub)
    ) {
      throw applicationError('PROVIDER_UNAVAILABLE', 'The provider is unavailable');
    }
    return {
      lineUserId: data.sub,
      displayName: typeof data.name === 'string' && data.name.length <= MAX_NAME ? data.name : '',
      issuedAt: data.iat,
      expiresAt: data.exp
    };
  }

  return { verifyIdToken };
}

module.exports = { createLineLoginClient };
