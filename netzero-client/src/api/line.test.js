import { createLineApi } from './line';
import { LINE, RESERVATIONS, RESERVATIONS_MY, USERS_ME, reservationCancel } from './endpoints';

function recordingHttp() {
  const calls = [];
  const answer = (method) => async (url, body) => {
    calls.push([method, url, body]);
    return { data: { success: true, data: { from: url } } };
  };
  return { calls, get: answer('get'), post: answer('post'), put: answer('put') };
}

test('shared request paths are defined once', () => {
  expect(RESERVATIONS).toBe('/api/v1/reservations');
  expect(RESERVATIONS_MY).toBe('/api/v1/reservations/my');
  expect(reservationCancel(12)).toBe('/api/v1/reservations/12/cancel');
  expect(USERS_ME).toBe('/api/v1/users/me');
  expect(LINE).toMatchObject({ SESSION: '/api/v1/auth/line/session', ACCOUNT: '/api/v1/auth/line/account',
    LINK: '/api/v1/auth/line/link', LINK_UNDO: '/api/v1/auth/line/link/undo', UNLINK: '/api/v1/auth/line/unlink',
    ORDER_TICKET_CHECK: '/api/v1/line/order-tickets/check', CONTACT: '/api/v1/line/me/contact' });
});

test('LINE api sends each documented body and returns data', async () => {
  const http = recordingHttp();
  const api = createLineApi(http);
  await expect(api.session('id-1')).resolves.toEqual({ from: LINE.SESSION });
  await api.account('id-2');
  await api.link('id-3');
  await api.undo('id-4');
  await api.undo('id-5', 'u'.repeat(43));
  await api.status();
  await api.unlink('pw');
  await api.checkTicket('t'.repeat(43), 'id-6');
  await api.saveContact({ phoneNumber: '0800000000', address: 'Somewhere', extra: 'ignored' });
  await api.account('id-7', { contactLineId: 'somchai.j' });
  await api.saveContact({ phoneNumber: '1', address: 'x', contactLineId: '' });
  expect(http.calls).toEqual([
    ['post', LINE.SESSION, { idToken: 'id-1' }],
    ['post', LINE.ACCOUNT, { idToken: 'id-2' }],
    ['post', LINE.LINK, { idToken: 'id-3', confirm: true }],
    ['post', LINE.LINK_UNDO, { idToken: 'id-4' }],
    ['post', LINE.LINK_UNDO, { idToken: 'id-5', undoId: 'u'.repeat(43) }],
    ['get', LINE.LINK, undefined],
    ['post', LINE.UNLINK, { password: 'pw' }],
    ['post', LINE.ORDER_TICKET_CHECK, { ticketId: 't'.repeat(43), idToken: 'id-6' }],
    ['put', LINE.CONTACT, { phoneNumber: '0800000000', address: 'Somewhere' }],
    ['post', LINE.ACCOUNT, { idToken: 'id-7', contact: { contactLineId: 'somchai.j' } }],
    ['put', LINE.CONTACT, { phoneNumber: '1', address: 'x', contactLineId: '' }]
  ]);
});
