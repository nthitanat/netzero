const { readBearerToken } = require('./bearerToken');

const read = (authorization) =>
  readBearerToken({ headers: authorization === undefined ? {} : { authorization } });

test('reads the second segment of a Bearer header', () => {
  expect(read('Bearer abc')).toBe('abc');
});

test('extra segments after the token are ignored, as the route auth always did', () => {
  expect(read('Bearer abc x')).toBe('abc');
  expect(read('Bearer abc x y')).toBe('abc');
});

test('anything but a Bearer scheme with a token gives null', () => {
  for (const value of [
    undefined,
    '',
    'Bearer',
    'Bearer ',
    'bearer abc',
    'Basic abc',
    'abc',
    ' Bearer abc'
  ]) {
    expect(read(value)).toBeNull();
  }
});

test('a header longer than 16384 characters gives null, even with a token in front', () => {
  expect(read(`Bearer ${'a'.repeat(16377)}`)).toBe('a'.repeat(16377));
  expect(read(`Bearer ${'a'.repeat(16378)}`)).toBeNull();
  expect(read(`Bearer abc ${'x'.repeat(17000)}`)).toBeNull();
});
