const {
  CLIENT_IDS,
  getClientPolicy,
  allowedClientIds,
  isBuyerRouteAllowed
} = require('./clientPolicy');

test('client ids are the three known sign-in clients', () => {
  expect(CLIENT_IDS).toEqual({
    PUBLIC: 'netzero-public',
    GLOCAL: 'glocal-netzero-session',
    LINE_LIFF: 'netzero-line-liff'
  });
  expect(allowedClientIds()).toEqual([
    'netzero-public',
    'glocal-netzero-session',
    'netzero-line-liff'
  ]);
});

test('existing clients keep their rules', () => {
  expect(getClientPolicy('netzero-public')).toEqual({
    isPublic: true,
    usesListedPrice: false,
    isBuyerOnly: false,
    refreshCheck: null
  });
  expect(getClientPolicy('glocal-netzero-session')).toEqual({
    isPublic: false,
    usesListedPrice: true,
    isBuyerOnly: false,
    refreshCheck: null
  });
  expect(getClientPolicy('unknown-client')).toBeNull();
  expect(getClientPolicy(undefined)).toBeNull();
  expect(getClientPolicy('toString')).toBeNull();
});

test('line client is public, buyer-only and uses listed prices', () => {
  expect(getClientPolicy('netzero-line-liff')).toEqual({
    isPublic: true,
    usesListedPrice: true,
    isBuyerOnly: true,
    refreshCheck: 'line-link'
  });
});

describe('buyer allow-list accepts the listed routes', () => {
  test.each([
    ['GET', '/products'],
    ['GET', '/products/recommended'],
    ['GET', '/products/filter-options'],
    ['GET', '/products/type/market'],
    ['GET', '/products/search/rice'],
    ['GET', '/products/12'],
    ['GET', '/products/12/thumbnail'],
    ['GET', '/products/12/cover'],
    ['GET', '/products/12/images'],
    ['GET', '/products/12/images/3'],
    ['GET', '/events'],
    ['GET', '/events/recommended'],
    ['GET', '/events/category/workshop'],
    ['GET', '/events/search/fair'],
    ['GET', '/events/4'],
    ['GET', '/events/4/thumbnail'],
    ['GET', '/events/4/poster'],
    ['GET', '/event-products'],
    ['GET', '/event-products/product/12/events'],
    ['GET', '/event-products/event/4/products'],
    ['GET', '/event-products/9'],
    ['GET', '/reservations/my'],
    ['GET', '/users/me'],
    ['GET', '/auth/line/link'],
    ['POST', '/reservations'],
    ['POST', '/reservations/5/cancel'],
    ['POST', '/line/order-tickets/check'],
    ['POST', '/auth/line/session'],
    ['POST', '/auth/line/account'],
    ['POST', '/auth/line/link/undo'],
    ['POST', '/auth/refresh'],
    ['POST', '/auth/logout'],
    ['PUT', '/line/me/contact']
  ])('%s %s', (method, path) => {
    expect(isBuyerRouteAllowed(method, path)).toBe(true);
  });
});

describe('buyer allow-list refuses seller and admin routes', () => {
  test.each([
    ['GET', '/products/my'],
    ['GET', '/reservations/my-products'],
    ['POST', '/reservations/1/confirm'],
    ['PUT', '/products/1'],
    ['POST', '/products/1/surveys'],
    ['GET', '/reservations/1'],
    ['POST', '/auth/line/unlink'],
    ['PUT', '/users/7']
  ])('%s %s', (method, path) => {
    expect(isBuyerRouteAllowed(method, path)).toBe(false);
  });
});

test('buyer allow-list refuses malformed ids, other methods and trailing segments', () => {
  expect(isBuyerRouteAllowed('GET', '/products/0')).toBe(false);
  expect(isBuyerRouteAllowed('GET', '/products/012')).toBe(false);
  expect(isBuyerRouteAllowed('GET', '/products/12/images/0')).toBe(false);
  expect(isBuyerRouteAllowed('POST', '/reservations/abc/cancel')).toBe(false);
  expect(isBuyerRouteAllowed('DELETE', '/reservations/5')).toBe(false);
  expect(isBuyerRouteAllowed('POST', '/products')).toBe(false);
  expect(isBuyerRouteAllowed('GET', '/products/12/thumbnail/extra')).toBe(false);
  expect(isBuyerRouteAllowed('GET', '/products/type/')).toBe(false);
  expect(isBuyerRouteAllowed('GET', '/products/type/a/b')).toBe(false);
  expect(isBuyerRouteAllowed('get', '/products')).toBe(false);
  expect(isBuyerRouteAllowed('GET', undefined)).toBe(false);
});
