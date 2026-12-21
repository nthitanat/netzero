// The single source of sign-in client ids and the rules each client carries.
const CLIENT_IDS = Object.freeze({
  PUBLIC: 'netzero-public',
  GLOCAL: 'glocal-netzero-session',
  LINE_LIFF: 'netzero-line-liff'
});

const POLICIES = new Map([
  [
    CLIENT_IDS.PUBLIC,
    { isPublic: true, usesListedPrice: false, isBuyerOnly: false, refreshCheck: null }
  ],
  [
    CLIENT_IDS.GLOCAL,
    { isPublic: false, usesListedPrice: true, isBuyerOnly: false, refreshCheck: null }
  ],
  [
    CLIENT_IDS.LINE_LIFF,
    { isPublic: true, usesListedPrice: true, isBuyerOnly: true, refreshCheck: 'line-link' }
  ]
]);
for (const policy of POLICIES.values()) Object.freeze(policy);

const ID = '[1-9]\\d*';
const SEGMENT = '[^/]+';
// Paths are relative to /api/v1. Anything not listed is refused for buyer-only clients.
const BUYER_ROUTES = {
  GET: [
    '/products',
    '/products/recommended',
    '/products/filter-options',
    `/products/type/${SEGMENT}`,
    `/products/search/${SEGMENT}`,
    `/products/${ID}`,
    `/products/${ID}/(?:thumbnail|cover|images)`,
    `/products/${ID}/images/${ID}`,
    '/events',
    '/events/recommended',
    `/events/category/${SEGMENT}`,
    `/events/search/${SEGMENT}`,
    `/events/${ID}`,
    `/events/${ID}/(?:thumbnail|poster)`,
    '/event-products',
    `/event-products/product/${ID}/events`,
    `/event-products/event/${ID}/products`,
    `/event-products/${ID}`,
    '/reservations/my',
    '/users/me',
    '/auth/line/link'
  ],
  POST: [
    '/reservations',
    `/reservations/${ID}/cancel`,
    '/line/order-tickets/check',
    '/auth/line/session',
    '/auth/line/account',
    '/auth/line/link/undo',
    '/auth/refresh',
    '/auth/logout'
  ],
  PUT: ['/line/me/contact']
};
const BUYER_PATTERNS = new Map(
  Object.entries(BUYER_ROUTES).map(([method, paths]) => [
    method,
    paths.map((pattern) => new RegExp(`^${pattern}$`))
  ])
);

function getClientPolicy(clientId) {
  return POLICIES.get(clientId) || null;
}

function allowedClientIds() {
  return [...POLICIES.keys()];
}

function isBuyerRouteAllowed(method, relativePath) {
  const patterns = BUYER_PATTERNS.get(method);
  return (
    Boolean(patterns) &&
    typeof relativePath === 'string' &&
    patterns.some((pattern) => pattern.test(relativePath))
  );
}

module.exports = { CLIENT_IDS, getClientPolicy, allowedClientIds, isBuyerRouteAllowed };
