import axios from 'axios';
import { createSessionStore } from '../api/sessionStore';
import { createSessionCoordinator, emptySession } from '../api/sessionCoordinator';
import { attachSessionTransport } from '../api/sessionTransport';
import { createLineApi } from '../api/line';
import { AUTH_LOGOUT, AUTH_REFRESH } from '../api/endpoints';
import * as liffSdk from './liffSdk';
import { TOO_MANY_ATTEMPTS } from './liffMessages';

// The LIFF pages keep their own session in memory only. It never touches the website's
// IndexedDB session, its cross-tab signal or its refresh lock (design 6.1, 7.4, 7.10).
export const LIFF_REFRESH_LOCK = 'netzero:liff-refresh';
export { TOO_MANY_ATTEMPTS };
const SIGN_IN_FAILED = 'LINE sign-in failed. Please close this page and open it again from LINE.';

function createPageLocks() {
  const queues = new Map();
  return {
    request(name, work) {
      const result = (queues.get(name) || Promise.resolve()).then(work);
      queues.set(name, result.catch(() => {}));
      return result;
    }
  };
}
const randomId = () => Array.from(window.crypto.getRandomValues(new Uint8Array(16)),
  byte => byte.toString(16).padStart(2, '0')).join('');
const asksForSignIn = error =>
  error?.response?.status === 401 || error?.response?.data?.code === 'REAUTHENTICATION_REQUIRED';

// Sign-in failures carry only a status, a safe code and a message: never the request
// config, whose body holds the LINE ID token.
function signInFailure(error) {
  const status = error?.response?.status;
  const code = error?.response?.data?.code;
  if (status === 429 || code === 'AUTH_OVERLOADED') {
    return Object.assign(new Error(TOO_MANY_ATTEMPTS), { code: 'AUTH_OVERLOADED', status: 429 });
  }
  const safe = new Error(SIGN_IN_FAILED);
  if (typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code)) safe.code = code;
  if (Number.isInteger(status)) safe.status = status;
  return safe;
}

export function createLiffSession({ sdk = liffSdk, baseURL = process.env.REACT_APP_API_BASE_URL, adapter,
  locks = createPageLocks(), id = randomId, now } = {}) {
  const options = { baseURL, timeout: 10000, headers: { 'Content-Type': 'application/json' } };
  if (adapter) options.adapter = adapter;
  // Sign-in, refresh and logout go out without the session transport.
  const authHttp = axios.create(options);
  const lineAuth = createLineApi(authHttp);
  // The memory store is private to this page, so this page is the only holder of the
  // refresh token and may rotate it (the website refuses refresh without durable storage
  // because other tabs share its tokens).
  const store = { ...createSessionStore(emptySession(), null), durable: true };
  const coordinator = createSessionCoordinator({
    store, locks, id, now, lockName: LIFF_REFRESH_LOCK,
    requestRefresh: async refreshToken => (await authHttp.post(AUTH_REFRESH, { refreshToken })).data.data,
    requestLogout: async refreshToken => (await authHttp.post(AUTH_LOGOUT, { refreshToken })).data.data
  });

  async function install(request) {
    const fence = await coordinator.beginSignIn();
    let data;
    try { data = await request(); } catch (error) { throw signInFailure(error); }
    await coordinator.installSession({ pair: data, user: data?.user, ...fence });
    return { status: 'signed-in' };
  }

  // One LINE sign-in per page load: later calls reuse the session in memory, which renews
  // through the normal refresh route.
  let signingIn = null;
  function signInWithLine() {
    if (!signingIn) {
      signingIn = (async () => {
        if ((await coordinator.current()).pair) return { status: 'signed-in' };
        const idToken = await sdk.idToken();
        try {
          return await install(() => lineAuth.session(idToken));
        } catch (error) {
          if (error.code === 'ACCOUNT_LINK_REQUIRED') return { status: 'needs-account' };
          throw error;
        }
      })().finally(() => { signingIn = null; });
    }
    return signingIn;
  }

  // `contact` holds the optional details from the account notice; only filled-in ones are sent.
  async function createLineAccount(contact = {}) {
    const filled = Object.fromEntries(Object.entries(contact).filter(([, value]) => value));
    const idToken = await sdk.idToken();
    return install(() => lineAuth.account(idToken, Object.keys(filled).length ? filled : undefined));
  }

  // R-12: when the session needs a new sign-in and refresh has failed, sign in with LINE
  // again automatically, once per page load. A failure (including 429) is never retried.
  let recovery = null, recoverySettled = false;
  const replaced = new Map();
  async function recover(fromGeneration, original) {
    if (!recovery) {
      recovery = (async () => {
        const stale = await coordinator.current();
        if (stale.pair) await coordinator.forget(stale);
        const result = await signInWithLine();
        if (result.status !== 'signed-in') throw original;
        return coordinator.current();
      })().finally(() => { recoverySettled = true; });
    } else if (recoverySettled) {
      throw original;
    }
    const state = await recovery;
    if (fromGeneration) replaced.set(fromGeneration, state.generation);
    return state;
  }

  const transportCoordinator = {
    ...coordinator,
    async ensureAccess() {
      try { return await coordinator.ensureAccess(); } catch (error) {
        if (error?.code !== 'REAUTHENTICATION_REQUIRED') throw error;
        return recover(null, error);
      }
    },
    async renewSession(args = {}) {
      try { return await coordinator.renewSession(args); } catch (error) {
        if (error?.code !== 'REAUTHENTICATION_REQUIRED') throw error;
        return recover(args.expected?.generation, error);
      }
    }
  };

  const http = attachSessionTransport(axios.create(options), transportCoordinator);
  // Added after the transport, so it runs before the transport's request step: a read that
  // is sent again after the automatic LINE sign-in expects the new generation.
  http.interceptors.request.use(config => {
    if (config.expectedAuthGeneration && replaced.has(config.expectedAuthGeneration)) {
      config.expectedAuthGeneration = replaced.get(config.expectedAuthGeneration);
    }
    return config;
  });
  // A write the server refused for sign-in stays failed (the transport never resends it).
  // The page renews the session so the next press works: refresh first, and only when that
  // fails, the one automatic LINE sign-in (R-12 order; renewSession above falls back).
  http.interceptors.response.use(response => response, async error => {
    const used = error?.config?.authSession;
    if (asksForSignIn(error) && used) {
      const active = await coordinator.current();
      if (active.pair && active.generation === used.generation) {
        await transportCoordinator.renewSession({ force: true, expected: { ...active, version: used.version } })
          .catch(() => {});
      }
    }
    throw error;
  });

  // After a connect or an undo the server has ended this page's LINE session: drop it from
  // memory (no logout call), and sign in with LINE again for the account the LINE id now has.
  async function forgetLineSession() {
    const state = await coordinator.current();
    if (state.pair) await coordinator.forget(state);
  }
  async function renewLineSession() {
    await forgetLineSession();
    return signInWithLine();
  }

  return { coordinator, http, signInWithLine, createLineAccount, forgetLineSession, renewLineSession };
}

const liffSession = createLiffSession();
export const liffCoordinator = liffSession.coordinator;
export const liffHttp = liffSession.http;
export const signInWithLine = liffSession.signInWithLine;
export const createLineAccount = liffSession.createLineAccount;
export const forgetLineSession = liffSession.forgetLineSession;
export const renewLineSession = liffSession.renewLineSession;
