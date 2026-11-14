import axios from 'axios';
import { attachSessionTransport } from './sessionTransport';

test('failed authenticated API requests expose only safe error fields', async () => {
  const fixture = 'fixture-access-credential';
  const instance = axios.create({ baseURL: window.location.origin, adapter: async config => {
    const error = new Error('Request failed');
    error.config = config;
    error.request = { headers: { Authorization: 'Bearer ' + fixture } };
    error.response = { config, request: error.request, status: 409,
      data: { code: 'CONFLICT', message: 'Product changed', privateToken: fixture } };
    throw error;
  } });
  attachSessionTransport(instance, { ensureAccess: async () => ({
    generation: 'first', version: 1, pair: { accessToken: fixture }
  }) });
  await expect(instance.get('/api/v1/products/1')).rejects.toMatchObject({
    response: { status: 409, data: { code: 'CONFLICT', message: 'Product changed' } },
    config: { authSession: { generation: 'first', version: 1 } }
  });
  try { await instance.get('/api/v1/products/1'); }
  catch (error) {
    expect(error.request).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain(fixture);
  }
});
