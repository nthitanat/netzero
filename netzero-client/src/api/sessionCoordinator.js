import axios from 'axios';
import { createSessionStore } from './sessionStore';
import { AUTH_LOGOUT, AUTH_REFRESH } from './endpoints';

const signalKey = 'netzero:session-changed';
const refreshLock = 'netzero:refresh-v2';

export function emptySession(generation = 'initial', revision = 0) {
  return { generation, revision, version: 0, pair: null, user: null, dispatch: null, loginAttempt: null };
}

function failure(code = 'REAUTHENTICATION_REQUIRED') {
  return Object.assign(new Error(code === 'SESSION_SUPERSEDED'
    ? 'The active sign-in changed' : 'Please sign in again'), { code });
}
const owns = (state, expected) => state.generation === expected.generation && state.version === expected.version;

function validPair(pair, user, now) {
  if (!pair || !Number.isSafeInteger(user?.id) || user.id <= 0 ||
    typeof pair.accessToken !== 'string' || !pair.accessToken ||
    typeof pair.refreshToken !== 'string' || !pair.refreshToken ||
    !/^[A-Za-z0-9_-]{43}$/.test(pair.sessionId || '') || pair.tokenType !== 'Bearer' ||
    !Number.isSafeInteger(pair.accessTokenExpiresAt) || pair.accessTokenExpiresAt <= now ||
    !Number.isSafeInteger(pair.refreshTokenExpiresAt) || pair.refreshTokenExpiresAt < pair.accessTokenExpiresAt) {
    throw failure();
  }
  const { accessToken, refreshToken, sessionId, accessTokenExpiresAt, refreshTokenExpiresAt, tokenType } = pair;
  return { accessToken, refreshToken, sessionId, accessTokenExpiresAt, refreshTokenExpiresAt, tokenType };
}

export function createSessionCoordinator({ store, locks, requestRefresh, requestLogout, id,
  now = () => Math.floor(Date.now() / 1000), announce = () => {}, lockName = refreshLock }) {
  let snapshot = emptySession();
  const listeners = new Set();
  function publish(state) {
    if (state.revision < snapshot.revision && state.generation !== 'initial') return snapshot;
    const changed = snapshot.revision !== state.revision || snapshot.generation !== state.generation;
    snapshot = state;
    if (changed) for (const listener of listeners) listener(state);
    return state;
  }
  const current = async () => publish(await store.read());
  async function change(update) {
    let wrote = false;
    const state = await store.update(previous => {
      const next = update(previous);
      if (next === previous) return previous;
      wrote = true;
      return { ...next, revision: previous.revision + 1 };
    });
    publish(state);
    if (wrote) announce();
    return state;
  }
  async function beginSignIn() {
    const attempt = id();
    const state = await change(previous => ({ ...previous, loginAttempt: attempt }));
    return { expectedGeneration: state.generation, expectedAttempt: attempt };
  }
  async function installSession({ pair, user, expectedGeneration, expectedAttempt }) {
    const credential = validPair(pair, user, now());
    const generation = id();
    const state = await change(previous => {
      if (previous.generation !== expectedGeneration || previous.loginAttempt !== expectedAttempt) return previous;
      return { ...emptySession(generation), pair: credential, user };
    });
    if (state.generation !== generation) throw failure('SESSION_SUPERSEDED');
    return state;
  }
  async function updateUser(user, expected) {
    return change(state => owns(state, expected) && state.pair && user?.id === state.user?.id
      ? { ...state, user } : state);
  }
  async function forget(expected) {
    return change(state => owns(state, expected) ? emptySession(id()) : state);
  }
  async function renewSession({ expected, force = false } = {}) {
    const requested = expected || await current();
    if (!requested.pair) throw failure();
    if (!store.durable || !locks?.request) {
      await forget(requested);
      throw failure();
    }
    return locks.request(lockName, async () => {
      const active = await current();
      if (active.generation !== requested.generation) throw failure('SESSION_SUPERSEDED');
      if (!active.pair) throw failure();
      if (active.version !== requested.version || (!force && !active.dispatch && active.pair.accessTokenExpiresAt > now())) return active;
      const owner = id();
      const claimed = await change(state => {
        if (!owns(state, active) || !state.pair) return state;
        if (state.dispatch || state.pair.refreshTokenExpiresAt <= now()) return emptySession(id());
        return { ...state, dispatch: owner };
      });
      if (claimed.dispatch !== owner) {
        if (!claimed.pair) throw failure();
        throw failure('SESSION_SUPERSEDED');
      }
      let next, user;
      try {
        const response = await requestRefresh(claimed.pair.refreshToken);
        user = response?.user;
        next = validPair(response, user, now());
        if (next.sessionId !== claimed.pair.sessionId || user.id !== claimed.user.id ||
          next.refreshToken === claimed.pair.refreshToken) throw failure();
      } catch {
        let cleared = false;
        await change(state => {
          if (!owns(state, claimed) || state.dispatch !== owner) return state;
          cleared = true;
          return emptySession(id());
        });
        throw failure(cleared ? undefined : 'SESSION_SUPERSEDED');
      }
      const installed = await change(state => owns(state, claimed) && state.dispatch === owner
        ? { ...state, pair: next, user, dispatch: null, version: state.version + 1 } : state);
      if (installed.generation !== claimed.generation || installed.version !== claimed.version + 1) {
        throw failure('SESSION_SUPERSEDED');
      }
      return installed;
    });
  }
  async function ensureAccess() {
    const state = await current();
    if (!state.pair || (!state.dispatch && state.pair.accessTokenExpiresAt > now())) return state;
    return renewSession({ expected: state });
  }
  async function signOut() {
    let proof;
    await change(state => { proof = state.pair?.refreshToken; return emptySession(id()); });
    if (!proof) return { success: true, revocation: 'not_present' };
    try {
      const result = await requestLogout(proof);
      return { success: true, revocation: result?.revocation === 'confirmed' ? 'confirmed' : 'unconfirmed' };
    } catch { return { success: true, revocation: 'unconfirmed' }; }
  }
  return { readSession: () => snapshot, current, beginSignIn, installSession, updateUser, forget, renewSession,
    ensureAccess, signOut, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
}

export const authHttp = axios.create({
  baseURL: process.env.REACT_APP_API_BASE_URL, timeout: 10000, headers: { 'Content-Type': 'application/json' }
});
const randomId = () => Array.from(window.crypto.getRandomValues(new Uint8Array(16)),
  byte => byte.toString(16).padStart(2, '0')).join('');
export const sessionCoordinator = createSessionCoordinator({
  store: createSessionStore(emptySession()), locks: typeof navigator === 'undefined' ? undefined : navigator.locks, id: randomId,
  requestRefresh: async refreshToken => (await authHttp.post(AUTH_REFRESH, { refreshToken })).data.data,
  requestLogout: async refreshToken => (await authHttp.post(AUTH_LOGOUT, { refreshToken })).data.data,
  announce: () => { try { localStorage.setItem(signalKey, randomId()); } catch {} }
});
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === signalKey) sessionCoordinator.current().catch(() => {});
  });
}
