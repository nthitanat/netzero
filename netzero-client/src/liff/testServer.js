// Test helper: a fake axios adapter that records each call (method and path, body, bearer).
export function fakeServer(handlers) {
  const calls = [];
  const adapter = async config => {
    const key = config.method.toUpperCase() + ' ' + config.url;
    const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
    const auth = config.headers?.get ? config.headers.get('Authorization') : config.headers?.Authorization;
    calls.push({ key, body, auth: auth || undefined });
    const [status, data] = handlers[key] ? handlers[key]({ body, auth }) : [404, { code: 'NOT_FOUND' }];
    if (status >= 400) {
      throw Object.assign(new Error('Request failed'), { config, request: {}, response: { status, data, config, headers: {} } });
    }
    return { status, data, statusText: 'OK', headers: {}, config };
  };
  return { adapter, calls };
}
export const ok = data => [200, { success: true, data }];
