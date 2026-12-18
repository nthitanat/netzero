const { createKeyedQuota } = require('./keyedQuota');

let now;
const clock = () => now;
beforeEach(() => {
  now = 1_000_000;
});

test('keyed quota allows limit then refuses, and evicts old keys', () => {
  const quota = createKeyedQuota({ limit: 3, windowMs: 1000, maxKeys: 2, clock });
  expect([1, 2, 3, 4].map(() => quota.take('a'))).toEqual([true, true, true, false]);
  expect(quota.take('b')).toBe(true);
  // A third key evicts the oldest key ('a'), whose window is forgotten.
  expect(quota.take('c')).toBe(true);
  expect(quota.size()).toBe(2);
  expect(quota.take('a')).toBe(true);
});

test('the window slides: old takes expire one by one', () => {
  const quota = createKeyedQuota({ limit: 2, windowMs: 1000, clock });
  expect(quota.take('k')).toBe(true);
  now += 600;
  expect(quota.take('k')).toBe(true);
  expect(quota.take('k')).toBe(false);
  now += 401;
  expect(quota.take('k')).toBe(true);
  expect(quota.take('k')).toBe(false);
  now += 600;
  expect(quota.take('k')).toBe(true);
});

test('a refused or recent key is kept over one touched earlier', () => {
  const quota = createKeyedQuota({ limit: 1, windowMs: 1000, maxKeys: 2, clock });
  quota.take('a');
  quota.take('b');
  expect(quota.take('a')).toBe(false);
  quota.take('c');
  // 'b' was the least recently touched, so it was evicted; 'a' is still limited.
  expect(quota.take('a')).toBe(false);
  expect(quota.take('b')).toBe(true);
});

test('keyed quota rejects invalid limits', () => {
  for (const options of [
    { limit: 0, windowMs: 1000 },
    { limit: 1, windowMs: 0 },
    { limit: 1, windowMs: 1000, maxKeys: 0 },
    { limit: 1.5, windowMs: 1000 }
  ]) {
    expect(() => createKeyedQuota(options)).toThrow(TypeError);
  }
});
