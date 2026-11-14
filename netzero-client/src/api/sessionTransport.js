import { sessionCoordinator } from './sessionCoordinator';

function sameApiOrigin(instance, config) {
  const origin = window.location.origin;
  return new URL(instance.getUri(config), origin).origin === new URL(instance.defaults.baseURL || origin, origin).origin;
}
function requiresSignIn(error) {
  return error.response?.status === 401 || error.response?.data?.code === 'REAUTHENTICATION_REQUIRED';
}

function safeFailure(error) {
  if (!error.config && !error.request && !error.response) return error;
  const status = error.response?.status;
  const body = error.response?.data;
  const safe = new Error(status ? 'Request failed (' + status + ')' : 'Network request failed');
  if (typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code)) safe.code = error.code;
  if (error.config?.authSession) safe.config = { authSession: error.config.authSession };
  if (Number.isInteger(status)) {
    const data = {};
    if (typeof body?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(body.code)) data.code = body.code;
    if (typeof body?.message === 'string' && body.message.length <= 1024) data.message = body.message;
    safe.response = { status, data };
  }
  return safe;
}

export function attachSessionTransport(instance, coordinator = sessionCoordinator) {
  instance.interceptors.request.use(async config => {
    if (!sameApiOrigin(instance, config)) {
      delete config.headers.Authorization;
      delete config.headers.authorization;
      return config;
    }
    const state = await coordinator.ensureAccess();
    if (config.expectedAuthGeneration && state.generation !== config.expectedAuthGeneration) {
      throw Object.assign(new Error('The active sign-in changed'), { code: 'SESSION_SUPERSEDED' });
    }
    config.authSession = { generation: state.generation, version: state.version };
    if (state.pair) config.headers.Authorization = 'Bearer ' + state.pair.accessToken;
    else {
      delete config.headers.Authorization;
      delete config.headers.authorization;
    }
    return config;
  });
  instance.interceptors.response.use(response => response, async error => {
    const config = error.config;
    if (!requiresSignIn(error) || !config?.authSession || config.authRetried) throw safeFailure(error);
    const active = await coordinator.current();
    if (!active.pair || active.generation !== config.authSession.generation) throw safeFailure(error);
    const method = config.method?.toLowerCase();
    // A failed mutation stays failed. Only explicitly safe reads may be sent again.
    if (method !== 'get' && method !== 'head') throw safeFailure(error);
    await coordinator.renewSession({ force: true, expected: { ...active, version: config.authSession.version } });
    return instance.request({ ...config, authRetried: true, expectedAuthGeneration: active.generation });
  });
  return instance;
}
