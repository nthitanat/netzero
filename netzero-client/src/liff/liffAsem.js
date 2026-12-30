import { asemLoginEnabled, createBinding, exchangeCode, isRef, startUrl } from '../api/asemLogin';
import { liffConnect } from './liffConnect';
import { safeNext } from './liffPaths';
import { liffPageUrl } from './liffBase';

// ASEM sign-in started from #/liff/link (design 6.7, 7.4). It uses the `liff-link` return
// target, so ASEM comes back to the LIFF page (`${PUBLIC_URL}/liff/`, R-22, equal to the server's
// NETZERO_LIFF_APP_URL) at #/auth/asem-complete. The binding waits in
// sessionStorage under its own key and is removed when read. The resulting website pair is
// returned to the page only (transient): it is never installed in a session coordinator and
// never written to IndexedDB, and the website's own ASEM key and fence are untouched.
export const LIFF_ASEM_KEY = 'netzero:liff-asem';
const TEN_MINUTES = 600000;
// `next` goes with the failure, so the next try still returns to the page the person came from.
const startAgain = next => Object.assign(new Error('Start ASEM sign-in again'), { next: safeNext(next) });

export function createLiffAsem({ enabled = asemLoginEnabled, http = liffConnect.http,
  assign = url => window.location.assign(url), storage = () => window.sessionStorage } = {}) {
  async function start({ next } = {}) {
    if (!enabled) throw new Error('ASEM sign-in is unavailable');
    const redirectUri = liffPageUrl();
    const { binding, verifier } = await createBinding('liff-link');
    const href = startUrl(binding);
    storage().setItem(LIFF_ASEM_KEY, JSON.stringify({ binding, verifier, redirectUri, next: safeNext(next),
      expiresAt: Date.now() + TEN_MINUTES }));
    assign(href);
  }

  // → { pair, next }: the pair for one connect call, and the safe page to return to.
  async function complete({ code, state }) {
    let pending = null;
    try { pending = JSON.parse(storage().getItem(LIFF_ASEM_KEY) || 'null'); } catch { pending = null; }
    storage().removeItem(LIFF_ASEM_KEY);
    if (!enabled || !isRef(code) || !isRef(state) || !pending?.binding || pending.binding.state !== state ||
      !(pending.expiresAt > Date.now())) throw startAgain(pending?.next);
    const { binding, verifier, redirectUri, next } = pending;
    let pair;
    try { pair = await exchangeCode({ http, code, verifier, redirectUri, binding }); } catch { throw startAgain(next); }
    return { pair, next: safeNext(next) };
  }

  return { enabled, start, complete };
}

export const liffAsem = createLiffAsem();
