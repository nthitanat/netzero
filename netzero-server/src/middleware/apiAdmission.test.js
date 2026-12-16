const { createApiAdmission } = require('./apiAdmission');

const base = '/api/v1';

function admissionFor(method, path) {
  const apiLimiter = jest.fn((req, res, next) => next('api'));
  const catalogLimiter = jest.fn((req, res, next) => next('catalog'));
  const admission = createApiAdmission({ apiLimiter, catalogLimiter, runtime: () => null, base });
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
