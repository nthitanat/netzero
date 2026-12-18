import { createLiffApi } from './liffApi';

function fakeHttp() {
  const calls = [];
  const answer = (method, url, body) => {
    calls.push({ method, url, body });
    const data = url === '/api/v1/users/me' ? { user: { id: 7 } } : { url };
    return Promise.resolve({ data: { success: true, data } });
  };
  return {
    calls,
    get: url => answer('GET', url),
    post: (url, body) => answer('POST', url, body),
    put: (url, body) => answer('PUT', url, body)
  };
}

test('LIFF page calls use the shared paths and return the data', async () => {
  const http = fakeHttp();
  const api = createLiffApi(http);
  await expect(api.product(12)).resolves.toEqual({ url: '/api/v1/products/12' });
  await api.productEvents(12);
  await expect(api.me()).resolves.toEqual({ id: 7 });
  await api.reserve({ product_id: 12, order_ticket_id: 't'.repeat(43) });
  await api.myReservations();
  await api.cancel(5);
  await api.checkTicket('t'.repeat(43), 'line-id-token');
  await api.saveContact({ phoneNumber: '081', address: 'Home' });
  expect(http.calls).toEqual([
    { method: 'GET', url: '/api/v1/products/12', body: undefined },
    { method: 'GET', url: '/api/v1/event-products/product/12/events', body: undefined },
    { method: 'GET', url: '/api/v1/users/me', body: undefined },
    { method: 'POST', url: '/api/v1/reservations', body: { product_id: 12, order_ticket_id: 't'.repeat(43) } },
    { method: 'GET', url: '/api/v1/reservations/my', body: undefined },
    { method: 'POST', url: '/api/v1/reservations/5/cancel', body: undefined },
    { method: 'POST', url: '/api/v1/line/order-tickets/check', body: { ticketId: 't'.repeat(43), idToken: 'line-id-token' } },
    { method: 'PUT', url: '/api/v1/line/me/contact', body: { phoneNumber: '081', address: 'Home' } }
  ]);
});
