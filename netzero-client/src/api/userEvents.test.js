import { axiosInstance } from './client';
import { userEventsService } from './userEvents';
import { apiCache, API_STATUS } from './types';

jest.mock('./client', () => {
  const http = { delete: jest.fn() };
  return { __esModule: true, default: http, axiosInstance: http };
});

beforeEach(() => {
  jest.clearAllMocks();
  apiCache.clear();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test('leaveEvent resolves after the server succeeds', async () => {
  axiosInstance.delete.mockResolvedValue({ data: { success: true } });
  apiCache.set('user-events-5', [{ id: 9 }]);
  apiCache.set('my-events', []);
  apiCache.set('unrelated', 1);

  const result = await userEventsService.leaveEvent(5, 9);

  expect(axiosInstance.delete).toHaveBeenCalledWith('/api/v1/user-events/user/5/event/9');
  expect(result).toMatchObject({ status: API_STATUS.SUCCESS });
  expect(apiCache.get('user-events-5')).toBeNull();
  expect(apiCache.get('my-events')).toBeNull();
  expect(apiCache.get('unrelated')).toBe(1);
});

test('ApiCache.keys returns a snapshot that survives deletion while iterating', () => {
  apiCache.set('a', 1);
  apiCache.set('b', 2);
  apiCache.set('c', 3);

  const keys = apiCache.keys();
  expect(keys).toEqual(['a', 'b', 'c']);

  for (const key of keys) apiCache.delete(key);

  expect(keys).toEqual(['a', 'b', 'c']);
  expect(apiCache.keys()).toEqual([]);
});
