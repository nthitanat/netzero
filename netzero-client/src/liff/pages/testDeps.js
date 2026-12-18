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
export const tempPair = { accessToken: 'temp-access', refreshToken: 'temp-refresh', sessionId: 's'.repeat(43),
  accessTokenExpiresAt: 4102444800, refreshTokenExpiresAt: 4102444900, tokenType: 'Bearer',
  user: { id: 31, firstName: 'Somchai', email: 'somchai@example.com', role: 'user' } };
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
    status: jest.fn(async () => ({ isLinked: false, linkedAt: null, maskedAccount: null, undoOffer: null })),
    ...over.api
  };
  // Calls made with a temporary website session or with no session (connect, undo).
  const connect = {
    passwordSignIn: jest.fn(async () => tempPair),
    link: jest.fn(async () => ({ linkedAt: '2026-12-18T10:00:00.000Z', movedReservationCount: 0 })),
    signOut: jest.fn(async () => {}),
    undo: jest.fn(async () => ({ restored: true })),
    ...over.connect
  };
  const asem = { enabled: true, start: jest.fn(async () => {}), complete: jest.fn(async () => ({ pair: tempPair, next: null })),
    ...over.asem };
  const sdk = { idToken: jest.fn(async () => 'line-id-token'), isInClient: jest.fn(() => true),
    sendMessages: jest.fn(async () => {}), close: jest.fn(), context: jest.fn(() => ({ type: 'utou' })), freshIdToken: jest.fn(async () => 'fresh-id-token'),
    openInBrowser: jest.fn(), ...over.sdk };
  return {
    api, sdk, order, connect, asem,
    renewLineSession: over.renewLineSession || jest.fn(async () => ({ status: 'signed-in' })),
    forgetLineSession: over.forgetLineSession || jest.fn(async () => {}),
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
          {path !== '/liff/link' && <Route path="/liff/link" element={<p>Link page</p>} />}
          {path !== '/liff/undo' && <Route path="/liff/undo" element={<p>Undo page</p>} />}
          {path !== '/liff/reserve' && <Route path="/liff/reserve" element={<p>Reserve page</p>} />}
          {path !== '/liff/reservations' && <Route path="/liff/reservations" element={<p>Reservations page</p>} />}
        </Routes>
      </MemoryRouter>
    </LiffDepsProvider>
  );
}
