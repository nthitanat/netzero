import '@testing-library/jest-dom';
import { fireEvent, screen } from '@testing-library/react';
import axios from 'axios';
import LiffAsemComplete from './LiffAsemComplete';
import { makeDeps, renderPage, tempPair } from '../testDeps';
import { createLiffAsem, LIFF_ASEM_KEY } from '../../liffAsem';
import { createLiffConnect } from '../../liffConnect';
import { fakeServer, ok } from '../../testServer';
import { AUTH_LOGOUT, LINE } from '../../../api/endpoints';

const SSO_COMPLETE = 'POST /api/v1/auth/sso/complete';
const CODE = 'c'.repeat(43);
const renderComplete = (deps, query) =>
  renderPage(deps, <LiffAsemComplete />, '/auth/asem-complete', '/auth/asem-complete?' + query);

let hadCrypto, baseUrl;
beforeEach(() => {
  hadCrypto = Object.getOwnPropertyDescriptor(window, 'crypto');
  Object.defineProperty(window, 'crypto', { configurable: true, value: require('crypto').webcrypto });
  // jsdom has no TextEncoder; the website's ASEM start uses it for the PKCE challenge.
  if (!global.TextEncoder) global.TextEncoder = require('util').TextEncoder;
  baseUrl = process.env.REACT_APP_API_BASE_URL;
  process.env.REACT_APP_API_BASE_URL = 'https://api.example.test';
  window.sessionStorage.clear();
});
afterEach(() => {
  if (hadCrypto) Object.defineProperty(window, 'crypto', hadCrypto); else delete window.crypto;
  if (baseUrl === undefined) delete process.env.REACT_APP_API_BASE_URL; else process.env.REACT_APP_API_BASE_URL = baseUrl;
});

test('ASEM completion inside LIFF connects without touching the website session', async () => {
  const server = fakeServer({
    [SSO_COMPLETE]: () => ok(tempPair),
    ['POST ' + LINE.LINK]: ({ auth }) => (auth === 'Bearer temp-access' ? ok({ movedReservationCount: 1 }) : [401, {}]),
    ['POST ' + AUTH_LOGOUT]: () => ok({ revocation: 'confirmed' })
  });
  const asem = createLiffAsem({ enabled: true, assign: jest.fn(), http: axios.create({ adapter: server.adapter }) });
  await asem.start({ next: '/liff/reservations' });
  const { binding } = JSON.parse(window.sessionStorage.getItem(LIFF_ASEM_KEY));

  const { sessionCoordinator } = require('../../../api/sessionCoordinator');
  const before = await sessionCoordinator.current();
  const open = jest.fn(() => { throw new Error('IndexedDB must not be opened'); });
  const hadIndexedDB = Object.getOwnPropertyDescriptor(window, 'indexedDB');
  Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open } });
  const setItem = jest.spyOn(Storage.prototype, 'setItem');
  try {
    const deps = makeDeps({ asem, connect: createLiffConnect({ adapter: server.adapter }),
      api: { myReservations: jest.fn(async () => [{ reservation_id: 4, status: 'pending', quantity: 1, product: { title: 'Mango' } }]) } });
    renderComplete(deps, `code=${CODE}&state=${binding.state}`);
    expect(await screen.findByText('Mango')).toBeInTheDocument();
    expect(server.calls.map(call => call.key)).toEqual([SSO_COMPLETE]);
    fireEvent.click(screen.getByRole('button', { name: 'เชื่อมต่อ' }));
    expect(await screen.findByRole('heading', { name: 'เชื่อมต่อแล้ว' })).toBeInTheDocument();
    expect(server.calls.map(call => call.key)).toEqual([SSO_COMPLETE, 'POST ' + LINE.LINK, 'POST ' + AUTH_LOGOUT]);
    expect(server.calls[1].body).toEqual({ idToken: 'fresh-id-token', confirm: true });
    expect(deps.renewLineSession).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('link', { name: 'ดำเนินการต่อ' }));
    expect(await screen.findByText('Reservations page')).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(LIFF_ASEM_KEY)).toBeNull();
    expect(window.sessionStorage.getItem('netzero:asem-sign-in')).toBeNull();
    expect(await sessionCoordinator.current()).toBe(before);
  } finally {
    setItem.mockRestore();
    if (hadIndexedDB) Object.defineProperty(window, 'indexedDB', hadIndexedDB); else delete window.indexedDB;
  }
});

test('completes once, even when rendered twice', async () => {
  const deps = makeDeps();
  renderComplete(deps, `code=${CODE}&state=${'s'.repeat(43)}`);
  await screen.findByRole('button', { name: 'เชื่อมต่อ' });
  expect(deps.asem.complete).toHaveBeenCalledTimes(1);
  expect(deps.asem.complete).toHaveBeenCalledWith({ code: CODE, state: 's'.repeat(43) });
});

test('when ASEM cannot complete inside LINE it offers the external browser', async () => {
  const deps = makeDeps({ asem: { complete: jest.fn(async () => { throw new Error('Start ASEM sign-in again'); }) } });
  renderComplete(deps, `code=${CODE}&state=${'s'.repeat(43)}`);
  expect(await screen.findByText('เปิดในเบราว์เซอร์เพื่อเชื่อมต่อด้วย ASEMLLLHUB')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'เปิดในเบราว์เซอร์' }));
  expect(deps.sdk.openInBrowser).toHaveBeenCalledWith(window.location.origin + '/liff/#/liff/link');
  expect(deps.connect.link).not.toHaveBeenCalled();
});

test('the external-browser link follows the LIFF base path (R-22)', async () => {
  const saved = process.env.PUBLIC_URL;
  try {
    process.env.PUBLIC_URL = '/netzero';
    const deps = makeDeps({ asem: { complete: jest.fn(async () => { throw new Error('Start ASEM sign-in again'); }) } });
    renderComplete(deps, `code=${CODE}&state=${'s'.repeat(43)}`);
    fireEvent.click(await screen.findByRole('button', { name: 'เปิดในเบราว์เซอร์' }));
    expect(deps.sdk.openInBrowser).toHaveBeenCalledWith(window.location.origin + '/netzero/liff/#/liff/link');
  } finally {
    process.env.PUBLIC_URL = saved;
  }
});

test('outside LINE a failed completion asks to start again', async () => {
  const deps = makeDeps({ sdk: { isInClient: jest.fn(() => false) },
    asem: { complete: jest.fn(async () => { throw new Error('x'); }) } });
  renderComplete(deps, `code=${CODE}&state=${'s'.repeat(43)}`);
  expect(await screen.findByText('เข้าสู่ระบบ ASEMLLLHUB ไม่สำเร็จ กรุณาเริ่มใหม่')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'เริ่มใหม่' }));
  expect(await screen.findByText('Link page')).toBeInTheDocument();
});

test('a failed completion keeps the order form for the next try and offers another way inside LINE', async () => {
  const next = '/liff/reserve?ticket=' + 'a'.repeat(43);
  const deps = makeDeps({ asem: { complete: jest.fn(async () => { throw Object.assign(new Error('x'), { next }); }) } });
  renderComplete(deps, `code=${CODE}&state=${'s'.repeat(43)}`);
  fireEvent.click(await screen.findByRole('button', { name: 'เปิดในเบราว์เซอร์' }));
  expect(deps.sdk.openInBrowser).toHaveBeenCalledWith(window.location.origin + '/liff/#/liff/link?next=' + encodeURIComponent(next));
  expect(screen.getByRole('link', { name: 'เลือกวิธีอื่น' })).toHaveAttribute('href', '/liff/link?next=' + encodeURIComponent(next));
});
