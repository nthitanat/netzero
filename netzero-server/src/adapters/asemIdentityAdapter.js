const { isRef, httpsUrl, fail } = require('../security/handoffProof');
const CLIENT = 'netzero-asem-login';
const PURPOSE = 'netzero_identity';

async function createPkce() {
  const { generateRandomCodeVerifier, calculatePKCECodeChallenge } = await import('oauth4webapi');
  const verifier = generateRandomCodeVerifier();
  return { verifier, challenge: await calculatePKCECodeChallenge(verifier) };
}
async function boundedJson(response) {
  if (!response.body || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '')) {
    throw fail('PROVIDER_UNAVAILABLE');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 65536) throw fail('PROVIDER_UNAVAILABLE');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
}
function createAsemIdentityAdapter({ issuer, asemBase, redirectUri, secret, fetchImpl = fetch, clock = Date.now }) {
  httpsUrl(issuer);
  httpsUrl(asemBase);
  httpsUrl(redirectUri);
  if (issuer !== asemBase + '/sso' || !isRef(secret)) throw fail('AUTH_NOT_READY');
  const basic = 'Basic ' + Buffer.from(CLIENT + ':' + secret).toString('base64');
  const settings = { clientId: CLIENT, purpose: PURPOSE, redirectUri };

  function authorize({ state, nonce, attemptId, challenge, silent }) {
    const url = new URL(asemBase + '/api/v1/sso/authorize');
    url.search = new URLSearchParams({ ...settings, state, nonce, attemptId,
      codeChallenge: challenge, codeChallengeMethod: 'S256', returnTarget: 'home',
      ...(silent && { prompt: 'none' }) }).toString();
    return url.href;
  }
  async function exchange({ code, verifier, nonce, attemptId }) {
    try {
      const response = await fetchImpl(asemBase + '/api/v1/sso/exchange', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { Authorization: basic, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ...settings, code, codeVerifier: verifier, nonce, attemptId })
      });
      if (response.status >= 400 && response.status < 500) {
        await response.body?.cancel();
        throw fail(response.status === 429 ? 'AUTH_OVERLOADED' : 'INVALID_GRANT');
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw fail('PROVIDER_UNAVAILABLE');
      }
      const { data } = await boundedJson(response);
      const now = Math.floor(clock() / 1000);
      const profile = data?.profile;
      if (data?.version !== 1 || data.issuer !== issuer || data.clientId !== CLIENT || data.purpose !== PURPOSE ||
        data.nonce !== nonce || data.attemptId !== attemptId || !isRef(data.subject) || !isRef(data.grantId) ||
        data.tokens !== undefined || data.platform !== undefined || !Number.isSafeInteger(data.expiresAt) ||
        data.expiresAt <= now || data.expiresAt > now + 90 || !Number.isSafeInteger(data.authenticatedAt) ||
        data.authenticatedAt > now + 30 || data.authenticatedAt < now - 7 * 86400 - 30 ||
        typeof profile?.email !== 'string' || profile.email.length > 255 || typeof profile.emailVerified !== 'boolean') {
        throw fail('PROVIDER_UNAVAILABLE');
      }
      const name = value => typeof value === 'string' && value.length <= 100 ? value : '';
      return { issuer, subject: data.subject, authenticatedAt: data.authenticatedAt,
        email: profile.email, firstName: name(profile.firstName), lastName: name(profile.lastName) };
    } catch (error) {
      if (['INVALID_GRANT','AUTH_OVERLOADED'].includes(error.code)) throw error;
      throw fail('PROVIDER_UNAVAILABLE');
    }
  }
  return { authorize, exchange };
}
module.exports = { createAsemIdentityAdapter, createPkce };
