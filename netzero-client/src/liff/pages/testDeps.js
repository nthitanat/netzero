// Test helpers for the LIFF pages: fake page dependencies and a router around a page.
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LiffDepsProvider } from '../liffDeps';

export const TICKET = 'T'.repeat(43);
export const product = { id: 12, title: 'Jasmine rice', description: 'Organic rice', price: 80, type: 'market',
  stock_quantity: 4, unassigned_stock_quantity: 4 };
export const me = { id: 7, phoneNumber: '0812345678', address: '1 Rama Road, Bangkok 10100' };
export const failure = (status, code, message) =>
  Object.assign(new Error('Request failed (' + status + ')'), { response: { status, data: { code, message } } });
export const networkFailure = () => Object.assign(new Error('Network request failed'), { code: 'ECONNABORTED' });

export function makeDeps(over = {}) {
  const order = [];
  const api = {
    checkTicket: jest.fn(async () => { order.push('check'); return { productId: 12, quantity: 2, expiresAt: '2026-12-18T10:30:00.000Z' }; }),
    product: jest.fn(async () => { order.push('product'); return product; }),
    productEvents: jest.fn(async () => []),
    me: jest.fn(async () => me),
    reserve: jest.fn(async body => ({ reservation_id: 99, quantity: body.quantity, status: 'pending' })),
    saveContact: jest.fn(async values => values),
    myReservations: jest.fn(async () => []),
    cancel: jest.fn(),
    ...over.api
  };
  const sdk = { idToken: jest.fn(async () => 'line-id-token'), isInClient: jest.fn(() => true),
    sendMessages: jest.fn(async () => {}), close: jest.fn(), ...over.sdk };
  return {
    api, sdk, order,
    signInWithLine: over.signInWithLine ||
      jest.fn(async () => { order.push('sign-in'); return { status: 'signed-in' }; }),
    createLineAccount: over.createLineAccount ||
      jest.fn(async () => { order.push('create-account'); return { status: 'signed-in' }; })
  };
}

export function renderPage(deps, element, path, entry) {
  return render(
    <LiffDepsProvider value={deps}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path={path} element={element} />
          <Route path="/liff/link" element={<p>Link page</p>} />
          {path !== '/liff/reservations' && <Route path="/liff/reservations" element={<p>Reservations page</p>} />}
        </Routes>
      </MemoryRouter>
    </LiffDepsProvider>
  );
}
