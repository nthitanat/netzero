const { createApiAdmission } = require('./apiAdmission');

const base = '/api/v1';

function admissionFor(method, path, options = {}) {
  const apiLimiter = jest.fn((req, res, next) => next('api'));
  const catalogLimiter = jest.fn((req, res, next) => next('catalog'));
  const imageLimiter = jest.fn((req, res, next) => next('image'));
  const glocalSessionLimiter = jest.fn((req, res, next) => next('glocal'));
  const admission = createApiAdmission({
    apiLimiter,
    catalogLimiter,
    imageLimiter,
    glocalSessionLimiter,
    runtime: options.runtime || (() => null),
    base,
    verifyAccess: options.verifyAccess
  });
  const req = { method, path, headers: options.headers || {} };
  let outcome;
  admission(req, {}, (value) => {
    outcome = value;
  });
  return options.withRequest ? { outcome, req } : outcome;
}

const glocalPayload = { client_id: 'glocal-netzero-session', sub: 42 };
const withClients = () => ({ clients: {} });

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

describe('Glocal-session budget', () => {
  const glocal = (extra = {}) => ({
    runtime: withClients,
    headers: { authorization: 'Bearer glocal' },
    verifyAccess: jest.fn(() => glocalPayload),
    ...extra
  });

  test('a Glocal session uses the per-account budget on any route and method', () => {
    const options = glocal({ withRequest: true });
    const { outcome, req } = admissionFor('PATCH', base + '/communities/1/members/2', options);
    expect(outcome).toBe('glocal');
    expect(req.glocalSessionAccountId).toBe('42');
    expect(options.verifyAccess).toHaveBeenCalledWith('glocal');
  });

  test('former exempt Glocal routes use the per-account budget', () => {
    expect(admissionFor('GET', base + '/reservations/my', glocal())).toBe('glocal');
    expect(admissionFor('GET', base + '/products/12', glocal())).toBe('glocal');
  });

  test("another client's token keeps the general budget", () => {
    const options = glocal({
      verifyAccess: jest.fn(() => ({ client_id: 'netzero-web', sub: 42 })),
      withRequest: true
    });
    const { outcome, req } = admissionFor('GET', base + '/reservations/my', options);
    expect(outcome).toBe('api');
    expect(req.glocalSessionAccountId).toBeUndefined();
  });

  test('an invalid token keeps the general budget', () => {
    const verifyAccess = jest.fn(() => {
      throw new Error('bad token');
    });
    expect(admissionFor('GET', base + '/reservations/my', glocal({ verifyAccess }))).toBe('api');
  });

  test('without the federation runtime a Glocal token keeps the general budget', () => {
    const options = glocal({ runtime: () => null });
    expect(admissionFor('GET', base + '/reservations/my', options)).toBe('api');
    expect(options.verifyAccess).not.toHaveBeenCalled();
  });

  test('a token over the length cap or without a subject keeps the general budget', () => {
    const long = glocal({ headers: { authorization: 'Bearer ' + 'a'.repeat(16384) } });
    expect(admissionFor('GET', base + '/reservations/my', long)).toBe('api');
    const noSub = glocal({
      verifyAccess: jest.fn(() => ({ client_id: 'glocal-netzero-session' }))
    });
    expect(admissionFor('GET', base + '/reservations/my', noSub)).toBe('api');
  });

  test('requests outside the API base and exchange routes are unchanged', () => {
    const options = glocal();
    expect(admissionFor('GET', '/other/reservations/my', options)).toBe('api');
    expect(options.verifyAccess).not.toHaveBeenCalled();
  });

  test('a Glocal session on a public catalog read uses the per-account budget', () => {
    expect(admissionFor('GET', base + '/glocal/products', glocal())).toBe('glocal');
  });
});

test('webhook bursts are not limited by the general per-IP budget', () => {
  // LINE's servers send every delivery from a few addresses; the webhook has its own budget.
  for (let i = 0; i < 500; i += 1) {
    expect(admissionFor('POST', base + '/line/webhook')).toBeUndefined();
  }
  // Even a Glocal-looking token does not move the webhook onto another budget.
  const verifyAccess = jest.fn(() => glocalPayload);
  const headers = { authorization: 'Bearer token' };
  expect(
    admissionFor('POST', base + '/line/webhook', { runtime: withClients, verifyAccess, headers })
  ).toBeUndefined();
  // Only POST to exactly the webhook path is exempt.
  for (const [method, path] of [
    ['GET', base + '/line/webhook'],
    ['PUT', base + '/line/webhook'],
    ['POST', base + '/line/webhook/extra'],
    ['POST', base + '/line/me/contact'],
    ['POST', '/line/webhook']
  ]) {
    expect(admissionFor(method, path)).toBe('api');
  }
});
