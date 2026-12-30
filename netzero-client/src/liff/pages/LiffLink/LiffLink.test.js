import '@testing-library/jest-dom';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import LiffLink from './LiffLink';
import { failure, makeDeps, networkFailure, renderPage, tempPair } from '../testDeps';
import { createLiffConnect } from '../../liffConnect';
import { fakeServer, ok } from '../../testServer';
import { AUTH_LOGIN, AUTH_LOGOUT, LINE } from '../../../api/endpoints';

const row = (id, title, status = 'pending') => ({ reservation_id: id, status, quantity: 2, option_of_delivery: 'pickup',
  product: { id: 12, title } });
const renderLink = (deps, entry = '/liff/link') => renderPage(deps, <LiffLink />, '/liff/link', entry);

async function signIn(email = 'somchai@example.com', password = 'secret-pass') {
  fireEvent.change(await screen.findByLabelText('อีเมล'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('รหัสผ่าน'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'เข้าสู่ระบบ' }));
}

test('connect sends confirm and a fresh ID token', async () => {
  const deps = makeDeps({ api: { myReservations: jest.fn(async () => [row(4, 'Jasmine rice'), row(5, 'Mango')]) } });
  renderLink(deps);
  await signIn();
  // The confirm screen lists what moves before anything is connected.
  expect(await screen.findByText('Jasmine rice')).toBeInTheDocument();
  expect(screen.getByText('Mango')).toBeInTheDocument();
  expect(screen.getByText(/การจองที่จะย้ายไปบัญชีนี้/)).toBeInTheDocument();
  expect(deps.connect.passwordSignIn).toHaveBeenCalledWith({ email: 'somchai@example.com', password: 'secret-pass' });
  expect(deps.connect.link).not.toHaveBeenCalled();
  expect(deps.sdk.freshIdToken).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'เชื่อมต่อ' }));
  expect(await screen.findByRole('heading', { name: 'เชื่อมต่อแล้ว' })).toBeInTheDocument();
  expect(deps.connect.link).toHaveBeenCalledTimes(1);
  expect(deps.connect.link).toHaveBeenCalledWith(tempPair, 'fresh-id-token');
  expect(deps.sdk.freshIdToken.mock.invocationCallOrder[0]).toBeLessThan(deps.connect.link.mock.invocationCallOrder[0]);
  expect(deps.sdk.idToken).not.toHaveBeenCalled();
});

test('the confirm screen says sellers of earlier orders will see the LINE name, before connecting', async () => {
  const deps = makeDeps();
  renderLink(deps);
  await signIn();
  expect(await screen.findByRole('button', { name: 'เชื่อมต่อ' })).toBeInTheDocument();
  expect(screen.getByText('ผู้ขายที่คุณสั่งซื้อ รวมถึงคำสั่งซื้อก่อนหน้าของบัญชีนี้ จะเห็นชื่อ LINE และข้อมูลติดต่อของคุณ'))
    .toBeInTheDocument();
  expect(deps.connect.link).not.toHaveBeenCalled();
});

test('temporary website session is signed out after connect', async () => {
  const deps = makeDeps();
  renderLink(deps);
  await signIn();
  fireEvent.click(await screen.findByRole('button', { name: 'เชื่อมต่อ' }));
  await screen.findByRole('heading', { name: 'เชื่อมต่อแล้ว' });
  expect(deps.connect.signOut).toHaveBeenCalledWith(tempPair);
  const order = [deps.connect.link, deps.connect.signOut, deps.renewLineSession].map(fn => fn.mock.invocationCallOrder[0]);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(deps.renewLineSession).toHaveBeenCalledTimes(1);
});

test('a failed sign-out or LINE renewal still shows Linked', async () => {
  const deps = makeDeps({ connect: { signOut: jest.fn(async () => { throw networkFailure(); }) },
    renewLineSession: jest.fn(async () => { throw networkFailure(); }) });
  renderLink(deps);
  await signIn();
  fireEvent.click(await screen.findByRole('button', { name: 'เชื่อมต่อ' }));
  expect(await screen.findByRole('heading', { name: 'เชื่อมต่อแล้ว' })).toBeInTheDocument();
});

test('website IndexedDB is never written during connect', async () => {
  const open = jest.fn(() => { throw new Error('IndexedDB must not be opened'); });
  const hadIndexedDB = Object.getOwnPropertyDescriptor(window, 'indexedDB');
  Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open } });
  const hadCrypto = Object.getOwnPropertyDescriptor(window, 'crypto');
  Object.defineProperty(window, 'crypto', { configurable: true, value: require('crypto').webcrypto });
  const setItem = jest.spyOn(Storage.prototype, 'setItem');
  try {
    const { sessionCoordinator } = require('../../../api/sessionCoordinator');
    const before = await sessionCoordinator.current();
    const server = fakeServer({
      ['POST ' + AUTH_LOGIN]: () => ok(tempPair),
      ['POST ' + LINE.LINK]: ({ auth }) => (auth === 'Bearer temp-access' ? ok({ movedReservationCount: 0 }) : [401, {}]),
      ['POST ' + AUTH_LOGOUT]: () => ok({ revocation: 'confirmed' })
    });
    const deps = makeDeps({ connect: createLiffConnect({ adapter: server.adapter }) });
    renderLink(deps);
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: 'เชื่อมต่อ' }));
    expect(await screen.findByRole('heading', { name: 'เชื่อมต่อแล้ว' })).toBeInTheDocument();
    expect(server.calls.map(call => call.key)).toEqual(['POST ' + AUTH_LOGIN, 'POST ' + LINE.LINK, 'POST ' + AUTH_LOGOUT]);
    expect(server.calls[1].body).toEqual({ idToken: 'fresh-id-token', confirm: true });
    expect(server.calls[2].body).toEqual({ refreshToken: 'temp-refresh' });
    expect(open).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(await sessionCoordinator.current()).toBe(before);
  } finally {
    setItem.mockRestore();
    if (hadIndexedDB) Object.defineProperty(window, 'indexedDB', hadIndexedDB); else delete window.indexedDB;
    if (hadCrypto) Object.defineProperty(window, 'crypto', hadCrypto); else delete window.crypto;
  }
});

test('the password is cleared from the form after sign-in and there is no Unlink control', async () => {
  const deps = makeDeps();
  renderLink(deps);
  expect(await screen.findByLabelText('รหัสผ่าน')).toHaveAttribute('type', 'password');
  expect(screen.queryByRole('button', { name: /ยกเลิกการเชื่อมต่อ/ })).toBeNull();
  await signIn();
  await screen.findByRole('button', { name: 'เชื่อมต่อ' });
  expect(screen.queryByText(/ยกเลิกการเชื่อมต่อ/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'ไม่ใช่ตอนนี้' }));
  expect(await screen.findByLabelText('รหัสผ่าน')).toHaveValue('');
  expect(deps.connect.signOut).toHaveBeenCalledWith(tempPair);
  expect(deps.connect.link).not.toHaveBeenCalled();
});

test('a person with no LINE account yet sees that nothing will move', async () => {
  const deps = makeDeps({ signInWithLine: jest.fn(async () => ({ status: 'needs-account' })) });
  renderLink(deps);
  await signIn();
  expect(await screen.findByText('ไม่มีการจองที่ต้องย้าย')).toBeInTheDocument();
  expect(deps.api.myReservations).not.toHaveBeenCalled();
  expect(deps.createLineAccount).not.toHaveBeenCalled();
});

test('a LINE already connected to an account says so and offers no sign-in', async () => {
  const deps = makeDeps({ api: { status: jest.fn(async () => ({ isLinked: true, maskedAccount: 'Somchai (s***@example.com)', undoOffer: null })) } });
  renderLink(deps);
  expect(await screen.findByText('LINE นี้เชื่อมต่อกับ Somchai (s***@example.com) อยู่แล้ว')).toBeInTheDocument();
  expect(screen.queryByLabelText('รหัสผ่าน')).toBeNull();
});

test('a wrong password shows the server message and connects nothing', async () => {
  const deps = makeDeps({ connect: { passwordSignIn: jest.fn(async () => { throw failure(401, 'UNAUTHORIZED', 'Invalid email or password'); }) } });
  renderLink(deps);
  await signIn();
  expect(await screen.findByRole('alert')).toHaveTextContent('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
  expect(deps.connect.link).not.toHaveBeenCalled();
});

test('a 429 on sign-in is not retried and removes the button', async () => {
  const deps = makeDeps({ connect: { passwordSignIn: jest.fn(async () => { throw failure(429, 'AUTH_OVERLOADED', 'x'); }) } });
  renderLink(deps);
  await signIn();
  expect(await screen.findByRole('alert')).toHaveTextContent('ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่');
  expect(screen.queryByRole('button', { name: 'เข้าสู่ระบบ' })).toBeNull();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(deps.connect.passwordSignIn).toHaveBeenCalledTimes(1);
});

test('a refused connect maps the code to clear text, signs out the temporary session and is not retried', async () => {
  const cases = [
    [failure(409, 'CONFLICT', 'This account is already connected to a LINE account'), 'บัญชีนี้เชื่อมต่อกับ LINE อื่นอยู่แล้ว'],
    [failure(401, 'REAUTHENTICATION_REQUIRED', 'x'), 'เข้าสู่ระบบไว้นานเกินไป กรุณาเข้าสู่ระบบใหม่อีกครั้ง'],
    [failure(401, 'INVALID_GRANT', 'x'), 'LINE ยืนยันตัวตนไม่สำเร็จ กรุณาปิดหน้านี้แล้วเปิดใหม่จาก LINE'],
    [failure(403, 'FORBIDDEN', 'x'), 'บัญชีนี้เชื่อมต่อกับ LINE ไม่ได้'],
    [failure(429, 'AUTH_OVERLOADED', 'x'), 'ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่'],
    [failure(503, 'PROVIDER_UNAVAILABLE', 'x'), "ยังยืนยันการเชื่อมต่อไม่ได้ กรุณาปิดหน้านี้แล้วเปิดใหม่จาก LINE เพื่อตรวจสอบ"],
    [networkFailure(), "ยังยืนยันการเชื่อมต่อไม่ได้ กรุณาปิดหน้านี้แล้วเปิดใหม่จาก LINE เพื่อตรวจสอบ"]
  ];
  for (const [error, text] of cases) {
    const deps = makeDeps({ connect: { link: jest.fn(async () => { throw error; }) } });
    const view = renderLink(deps);
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: 'เชื่อมต่อ' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    await waitFor(() => expect(deps.connect.signOut).toHaveBeenCalledWith(tempPair));
    expect(deps.connect.link).toHaveBeenCalledTimes(1);
    expect(deps.renewLineSession).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'เชื่อมต่อ' })).toBeNull();
    view.unmount();
  }
});

test('an unfinished LINE sign-in for the fresh ID token shows the timeout message and connects nothing', async () => {
  const unfinished = Object.assign(new Error('x'), { code: 'LINE_SIGN_IN_UNFINISHED' });
  const deps = makeDeps({ sdk: { freshIdToken: jest.fn(async () => { throw unfinished; }) } });
  renderLink(deps);
  await signIn();
  fireEvent.click(await screen.findByRole('button', { name: 'เชื่อมต่อ' }));
  expect(await screen.findByRole('alert')).toHaveTextContent("เข้าสู่ระบบด้วย LINE ไม่สำเร็จ กรุณาปิดหน้านี้แล้วเปิดใหม่จาก LINE");
  expect(deps.connect.link).not.toHaveBeenCalled();
  await waitFor(() => expect(deps.connect.signOut).toHaveBeenCalledWith(tempPair));
});

test('after linking, a safe next path continues there', async () => {
  const next = '/liff/reserve?ticket=' + 'a'.repeat(43);
  const deps = makeDeps();
  renderLink(deps, '/liff/link?next=' + encodeURIComponent(next));
  await signIn();
  fireEvent.click(await screen.findByRole('button', { name: 'เชื่อมต่อ' }));
  fireEvent.click(await screen.findByRole('link', { name: 'ดำเนินการต่อ' }));
  expect(await screen.findByText('Reserve page')).toBeInTheDocument();
});

test('an unsafe next path is ignored (open-redirect cases)', async () => {
  const unsafe = ['https://evil.example/', '//evil.example/liff/', '/liff//evil.example', '/liff/%2F%2Fevil.example',
    '/liff/\\evil.example', '/liff/javascript:alert(1)', '/market', '/liff/../market'];
  for (const next of unsafe) {
    const deps = makeDeps();
    const view = renderLink(deps, '/liff/link?next=' + encodeURIComponent(next));
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: 'เชื่อมต่อ' }));
    await screen.findByRole('heading', { name: 'เชื่อมต่อแล้ว' });
    expect(screen.queryByRole('link', { name: 'ดำเนินการต่อ' })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'ดูการจองของฉัน' }));
    expect(await screen.findByText('Reservations page')).toBeInTheDocument();
    view.unmount();
  }
});

test('Sign in with ASEM starts the LIFF ASEM sign-in with the safe next path', async () => {
  const next = '/liff/reservations';
  const deps = makeDeps();
  renderLink(deps, '/liff/link?next=' + encodeURIComponent(next));
  fireEvent.click(await screen.findByRole('button', { name: 'เข้าสู่ระบบด้วย ASEMLLLHUB' }));
  await waitFor(() => expect(deps.asem.start).toHaveBeenCalledWith({ next }));
});

test('no ASEM button when ASEM sign-in is switched off', async () => {
  renderLink(makeDeps({ asem: { enabled: false } }));
  await screen.findByLabelText('รหัสผ่าน');
  expect(screen.queryByRole('button', { name: 'เข้าสู่ระบบด้วย ASEMLLLHUB' })).toBeNull();
});

const LINE_ONLY = 'ย้อนกลับ';
for (const [entry, page] of [['/liff/link', 'Reservations page'], ['/liff/link?next=/liff/reserve?ticket=abc', 'Reserve page']]) {
  test(`a person with no account can go back to the account choices from ${entry}`, async () => {
    const deps = makeDeps({ signInWithLine: jest.fn(async () => ({ status: 'needs-account' })) });
    renderLink(deps, entry);
    fireEvent.click(await screen.findByRole('button', { name: LINE_ONLY }));
    expect(await screen.findByText(page)).toBeInTheDocument();
    // The account notice on that page is what creates an account.
    expect(deps.createLineAccount).not.toHaveBeenCalled();
  });
}

test.each([
  ['is still being checked', () => new Promise(() => {})],
  ['could not be checked', async () => { throw networkFailure(); }],
  ['already has an account', async () => ({ status: 'signed-in' })]
])('the way back is not offered when the LINE %s', async (name, signInWithLine) => {
  const deps = makeDeps({ signInWithLine: jest.fn(signInWithLine) });
  renderLink(deps);
  await screen.findByLabelText('อีเมล');
  await waitFor(() => expect(deps.signInWithLine).toHaveBeenCalled());
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(screen.queryByRole('button', { name: LINE_ONLY })).toBeNull();
});
