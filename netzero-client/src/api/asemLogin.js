import { authHttp, sessionCoordinator } from './sessionCoordinator';

export const asemLoginEnabled = process.env.REACT_APP_NETZERO_ASEM_LOGIN_ENABLED === 'true';
const key = 'netzero:asem-sign-in';
const isRef = value => /^[A-Za-z0-9_-]{43}$/.test(value || '');
const base64url = value => window.btoa(String.fromCharCode(...value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ref = () => base64url(window.crypto.getRandomValues(new Uint8Array(32)));

export async function startAsemLogin(destination) {
  if (!asemLoginEnabled) throw new Error('ASEM sign-in is unavailable');
  const verifier = ref();
  const challenge = base64url(new Uint8Array(await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const { origin, pathname } = window.location;
  const redirectUri = origin + pathname;
  const url = new URL((process.env.REACT_APP_API_BASE_URL || '').replace(/\/$/, '') + '/api/v1/auth/sso/asem/start', origin);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('ASEM sign-in needs a secure connection');
  const binding = { attemptId: ref(), state: ref(), nonce: ref(), codeChallenge: challenge,
    codeChallengeMethod: 'S256', returnTarget: 'netzero-market' };
  const fence = await sessionCoordinator.beginSignIn();
  window.sessionStorage.setItem(key, JSON.stringify({ binding, fence, verifier, redirectUri, destination, expiresAt: Date.now() + 600000 }));
  url.search = new URLSearchParams(binding).toString();
  window.location.assign(url.href);
}

export async function completeAsemLogin({ code, state }) {
  if (!asemLoginEnabled || !isRef(code) || !isRef(state)) throw new Error('Start ASEM sign-in again');
  const pending = JSON.parse(window.sessionStorage.getItem(key) || 'null');
  if (pending?.binding?.state !== state || pending.expiresAt <= Date.now()) throw new Error('Start ASEM sign-in again');
  window.sessionStorage.removeItem(key);
  const { binding, fence, verifier, redirectUri, destination } = pending;
  const current = await sessionCoordinator.current();
  if (current.generation !== fence.expectedGeneration || current.loginAttempt !== fence.expectedAttempt) {
    throw new Error('The active sign-in changed');
  }
  try {
    const { data: response } = await authHttp.post('/api/v1/auth/sso/complete', {
      code, codeVerifier: verifier, redirectUri, nonce: binding.nonce, attemptId: binding.attemptId,
      clientId: 'netzero-public', purpose: 'netzero_asem_session'
    });
    if (!response?.success) throw new Error('Invalid sign-in result');
    await sessionCoordinator.installSession({ pair: response.data, user: response.data?.user, ...fence });
    return destination;
  } catch {
    throw new Error('Could not complete ASEM sign-in. Start a new sign-in to try again.');
  }
}
