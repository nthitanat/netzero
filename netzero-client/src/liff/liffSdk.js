import liff from '@line/liff';
import { SIGN_IN_UNFINISHED } from './liffMessages';

// Every use of the LIFF SDK goes through this module, so tests mock only this file.
// Built against LINE's documented behaviour; the Task 19 phone spike may adjust login and
// ID-token freshness.
let ready = null;

export function init(liffId) {
  if (typeof liffId !== 'string' || !liffId) throw new Error('Open this page from LINE');
  if (!ready) ready = liff.init({ liffId }).catch(error => { ready = null; throw error; });
  return ready;
}

async function whenReady() {
  if (!ready) throw new Error('LIFF is not ready');
  await ready;
}

// LINE login normally leaves the page, so the promise does not settle. Inside some LINE
// browsers login does nothing; after LOGIN_TIMEOUT_MS the promise rejects with a typed error
// so the page can say so instead of waiting forever.
export const LOGIN_TIMEOUT_MS = 10000;
function login() {
  liff.login({ redirectUri: window.location.href });
  return new Promise((resolve, reject) => {
    setTimeout(() => reject(Object.assign(new Error(SIGN_IN_UNFINISHED), { code: 'LINE_SIGN_IN_UNFINISHED' })),
      LOGIN_TIMEOUT_MS);
  });
}

export async function idToken() {
  await whenReady();
  if (!liff.isLoggedIn()) return login();
  return liff.getIDToken() || login();
}

export async function freshIdToken({ maxAgeSeconds = 300, now = () => Math.floor(Date.now() / 1000) } = {}) {
  await whenReady();
  if (!liff.isLoggedIn()) return login();
  const decoded = liff.getDecodedIDToken();
  const at = now();
  if (!decoded || !Number.isFinite(decoded.iat) || at - decoded.iat > maxAgeSeconds ||
    (Number.isFinite(decoded.exp) && decoded.exp <= at)) return login();
  return liff.getIDToken() || login();
}

export function sendMessages(messages) {
  return liff.sendMessages(messages);
}

export function close() {
  liff.closeWindow();
}

// The chat the page was opened from ({ type: 'utou' | 'group' | 'room' | 'external' | 'none', … })
// or null.
export function context() {
  return liff.getContext();
}

export function isInClient() {
  return liff.isInClient();
}

// Opens a page in the phone's own browser (the accepted fallback for ASEM sign-in, 7.4).
export function openInBrowser(url) {
  liff.openWindow({ url, external: true });
}
