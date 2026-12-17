process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://example.org/netzero-api';

const { imageUrl } = require('./imageSerializer');

test('imageUrl appends the version only when it is a positive integer', () => {
  const base = 'https://example.org/netzero-api/api/v1';
  expect(imageUrl({ path: '/products/7/cover', version: 3 })).toBe(base + '/products/7/cover?v=3');
  for (const version of [undefined, null, 0, -1, 1.5, '3', NaN]) {
    expect(imageUrl({ path: '/products/7/cover', version })).toBe(base + '/products/7/cover');
  }
});
