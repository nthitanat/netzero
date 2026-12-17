const { createApiAdmission } = require('./apiAdmission');

const base = '/api/v1';

function admissionFor(method, path) {
  const apiLimiter = jest.fn((req, res, next) => next('api'));
  const catalogLimiter = jest.fn((req, res, next) => next('catalog'));
  const imageLimiter = jest.fn((req, res, next) => next('image'));
  const admission = createApiAdmission({
    apiLimiter,
    catalogLimiter,
    imageLimiter,
    runtime: () => null,
    base
  });
  let outcome;
  admission({ method, path, headers: {} }, {}, (value) => {
    outcome = value;
  });
  return outcome;
}

test('catalog reads use the catalog budget; /communities/my and writes do not', () => {
  for (const path of [
    '/glocal/products',
    '/glocal/products/12',
    '/communities',
    '/communities/hmong-nan-khun-sathan'
  ]) {
    expect(admissionFor('GET', base + path)).toBe('catalog');
  }
  expect(admissionFor('HEAD', base + '/glocal/products')).toBe('catalog');
  for (const [method, path] of [
    ['GET', '/communities/my'],
    ['GET', '/communities/1/members'],
    ['POST', '/communities'],
    ['GET', '/glocal/survey-checkins'],
    ['GET', '/glocal/products/not-a-number'],
    ['GET', '/products']
  ]) {
    expect(admissionFor(method, base + path)).toBe('api');
  }
});

test('image reads use the image budget', () => {
  for (const [method, path] of [
    ['GET', '/products/3/cover'],
    ['GET', '/products/3/thumbnail'],
    ['GET', '/products/3/images/5'],
    ['HEAD', '/events/4/poster'],
    ['GET', '/events/4/thumbnail'],
    ['OPTIONS', '/communities/2/images/9'],
    ['GET', '/communities/2/images/9'],
    // The signed-in editor preview of a member photo.
    ['GET', '/communities/2/members/31/photo'],
    ['HEAD', '/communities/2/members/31/photo']
  ]) {
    expect(admissionFor(method, base + path)).toBe('image');
  }
});

test('course images use the image budget', () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    expect(admissionFor(method, base + '/courses/3/images/5')).toBe('image');
  }
  for (const [method, path] of [
    ['GET', '/courses/3/images'],
    ['GET', '/courses/0/images/5'],
    ['GET', '/courses/3/images/0'],
    ['GET', '/courses/3/images/5/x'],
    ['PUT', '/courses/3/images/5'],
    ['DELETE', '/courses/3/images/5']
  ]) {
    expect(admissionFor(method, base + path)).toBe('api');
  }
});

test('JSON reads keep the general budget', () => {
  for (const [method, path] of [
    ['GET', '/products/3/images'],
    ['GET', '/products/3'],
    ['GET', '/products/abc/cover'],
    ['GET', '/products/0/cover'],
    ['GET', '/communities/2/images'],
    ['POST', '/products/3/upload/cover'],
    ['PUT', '/communities/2/images/9'],
    ['DELETE', '/communities/2/images/9'],
    ['PUT', '/communities/2/members/31/photo'],
    ['DELETE', '/communities/2/members/31/photo'],
    ['GET', '/communities/2/members/31'],
    ['GET', '/communities/2/members/0/photo']
  ]) {
    expect(admissionFor(method, base + path)).toBe('api');
  }
});

test('Glocal community reads use the catalog budget', () => {
  expect(admissionFor('GET', base + '/glocal/communities')).toBe('catalog');
  expect(admissionFor('GET', base + '/glocal/communities/dot-dot-cafe-community')).toBe('catalog');
  expect(admissionFor('HEAD', base + '/glocal/communities/dot-dot-cafe-community')).toBe('catalog');
  expect(admissionFor('POST', base + '/glocal/communities')).toBe('api');
  expect(admissionFor('GET', base + '/glocal/communities/Not A Slug')).toBe('api');
});

test('course catalog reads use the catalog budget', () => {
  for (const path of [
    '/glocal/course-categories',
    '/glocal/courses',
    '/glocal/courses/course-007',
    '/glocal/courses/1'
  ]) {
    expect(admissionFor('GET', base + path)).toBe('catalog');
  }
  expect(admissionFor('HEAD', base + '/glocal/courses')).toBe('catalog');
  expect(admissionFor('POST', base + '/glocal/courses')).toBe('api');
  expect(admissionFor('GET', base + '/glocal/course-categories/x')).toBe('api');
});

test('course detail budget', () => {
  for (const path of [
    '/glocal/courses/..',
    '/glocal/courses/' + 'a'.repeat(81),
    '/glocal/courses/a%2Fb',
    '/glocal/courses/-bad',
    '/glocal/courses/bad-',
    '/glocal/courses/'
  ]) {
    expect([path, admissionFor('GET', base + path)]).toEqual([path, 'api']);
  }
  expect(admissionFor('GET', base + '/glocal/courses/' + 'a'.repeat(80))).toBe('catalog');
});
