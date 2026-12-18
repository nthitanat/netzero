import liff from '@line/liff';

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

// LINE login leaves the page; the promise never settles because the page reloads.
function login() {
  liff.login({ redirectUri: window.location.href });
  return new Promise(() => {});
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

export function isInClient() {
  return liff.isInClient();
}
