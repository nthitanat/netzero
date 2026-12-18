// Request paths used by both the website and the LIFF pages, defined once.
export const RESERVATIONS = '/api/v1/reservations';
export const RESERVATIONS_MY = RESERVATIONS + '/my';
export const reservationCancel = id => `${RESERVATIONS}/${encodeURIComponent(String(id))}/cancel`;
export const USERS_ME = '/api/v1/users/me';
export const productPath = id => `/api/v1/products/${encodeURIComponent(String(id))}`;
export const productEventsPath = id => `/api/v1/event-products/product/${encodeURIComponent(String(id))}/events`;
export const AUTH_LOGIN = '/api/v1/auth/login';
export const AUTH_REFRESH = '/api/v1/auth/refresh';
export const AUTH_LOGOUT = '/api/v1/auth/logout';

export const LINE = Object.freeze({
  SESSION: '/api/v1/auth/line/session',
  ACCOUNT: '/api/v1/auth/line/account',
  LINK: '/api/v1/auth/line/link',
  LINK_UNDO: '/api/v1/auth/line/link/undo',
  UNLINK: '/api/v1/auth/line/unlink',
  ORDER_TICKET_CHECK: '/api/v1/line/order-tickets/check',
  CONTACT: '/api/v1/line/me/contact'
});
