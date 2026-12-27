import '@testing-library/jest-dom';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import LiffLink from './LiffLink';
import { failure, makeDeps, networkFailure, renderPage, tempPair } from './testDeps';
import { createLiffConnect } from '../liffConnect';
import { fakeServer, ok } from '../testServer';
import { AUTH_LOGIN, AUTH_LOGOUT, LINE } from '../../api/endpoints';

const row = (id, title, status = 'pending') => ({ reservation_id: id, status, quantity: 2, option_of_delivery: 'pickup',
  product: { id: 12, title } });
const renderLink = (deps, entry = '/liff/link') => renderPage(deps, <LiffLink />, '/liff/link', entry);

async function signIn(email = 'somchai@example.com', password = 'secret-pass') {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

test('connect sends confirm and a fresh ID token', async () => {
  const deps = makeDeps({ api: { myReservations: jest.fn(async () => [row(4, 'Jasmine rice'), row(5, 'Mango')]) } });
  renderLink(deps);
  await signIn();
  // The confirm screen lists what moves before anything is connected.
  expect(await screen.findByText('Jasmine rice')).toBeInTheDocument();
  expect(screen.getByText('Mango')).toBeInTheDocument();
  expect(screen.getByText(/These orders made with LINE will move to this account/)).toBeInTheDocument();
  expect(deps.connect.passwordSignIn).toHaveBeenCalledWith({ email: 'somchai@example.com', password: 'secret-pass' });
  expect(deps.connect.link).not.toHaveBeenCalled();
  expect(deps.sdk.freshIdToken).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
  expect(await screen.findByRole('heading', { name: 'Linked' })).toBeInTheDocument();
  expect(deps.connect.link).toHaveBeenCalledTimes(1);
  expect(deps.connect.link).toHaveBeenCalledWith(tempPair, 'fresh-id-token');
  expect(deps.sdk.freshIdToken.mock.invocationCallOrder[0]).toBeLessThan(deps.connect.link.mock.invocationCallOrder[0]);
  expect(deps.sdk.idToken).not.toHaveBeenCalled();
});

test('the confirm screen says sellers of earlier orders will see the LINE name, before connecting', async () => {
  const deps = makeDeps();
  renderLink(deps);
  await signIn();
  expect(await screen.findByRole('button', { name: 'Connect' })).toBeInTheDocument();
  expect(screen.getByText('Sellers you order from, including on this account\'s earlier orders, will see your LINE name and contact details.'))
    .toBeInTheDocument();
  expect(deps.connect.link).not.toHaveBeenCalled();
});

test('temporary website session is signed out after connect', async () => {
  const deps = makeDeps();
  renderLink(deps);
  await signIn();
  fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
  await screen.findByRole('heading', { name: 'Linked' });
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
  fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
  expect(await screen.findByRole('heading', { name: 'Linked' })).toBeInTheDocument();
});

test('website IndexedDB is never written during connect', async () => {
  const open = jest.fn(() => { throw new Error('IndexedDB must not be opened'); });
  const hadIndexedDB = Object.getOwnPropertyDescriptor(window, 'indexedDB');
  Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open } });
  const hadCrypto = Object.getOwnPropertyDescriptor(window, 'crypto');
  Object.defineProperty(window, 'crypto', { configurable: true, value: require('crypto').webcrypto });
  const setItem = jest.spyOn(Storage.prototype, 'setItem');
  try {
    const { sessionCoordinator } = require('../../api/sessionCoordinator');
    const before = await sessionCoordinator.current();
    const server = fakeServer({
      ['POST ' + AUTH_LOGIN]: () => ok(tempPair),
      ['POST ' + LINE.LINK]: ({ auth }) => (auth === 'Bearer temp-access' ? ok({ movedReservationCount: 0 }) : [401, {}]),
      ['POST ' + AUTH_LOGOUT]: () => ok({ revocation: 'confirmed' })
    });
    const deps = makeDeps({ connect: createLiffConnect({ adapter: server.adapter }) });
    renderLink(deps);
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('heading', { name: 'Linked' })).toBeInTheDocument();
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
  expect(await screen.findByLabelText('Password')).toHaveAttribute('type', 'password');
  expect(screen.queryByRole('button', { name: /unlink/i })).toBeNull();
  await signIn();
  await screen.findByRole('button', { name: 'Connect' });
  expect(screen.queryByText(/unlink/i)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(await screen.findByLabelText('Password')).toHaveValue('');
  expect(deps.connect.signOut).toHaveBeenCalledWith(tempPair);
  expect(deps.connect.link).not.toHaveBeenCalled();
});

test('a person with no LINE account yet sees that nothing will move', async () => {
  const deps = makeDeps({ signInWithLine: jest.fn(async () => ({ status: 'needs-account' })) });
  renderLink(deps);
  await signIn();
  expect(await screen.findByText('No orders will move.')).toBeInTheDocument();
  expect(deps.api.myReservations).not.toHaveBeenCalled();
  expect(deps.createLineAccount).not.toHaveBeenCalled();
});

test('a LINE already connected to an account says so and offers no sign-in', async () => {
  const deps = makeDeps({ api: { status: jest.fn(async () => ({ isLinked: true, maskedAccount: 'Somchai (s***@example.com)', undoOffer: null })) } });
  renderLink(deps);
  expect(await screen.findByText('This LINE is already connected to Somchai (s***@example.com).')).toBeInTheDocument();
  expect(screen.queryByLabelText('Password')).toBeNull();
});

test('a wrong password shows the server message and connects nothing', async () => {
  const deps = makeDeps({ connect: { passwordSignIn: jest.fn(async () => { throw failure(401, 'UNAUTHORIZED', 'Invalid email or password'); }) } });
  renderLink(deps);
  await signIn();
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
  expect(deps.connect.link).not.toHaveBeenCalled();
});

test('a 429 on sign-in is not retried and removes the button', async () => {
  const deps = makeDeps({ connect: { passwordSignIn: jest.fn(async () => { throw failure(429, 'AUTH_OVERLOADED', 'x'); }) } });
  renderLink(deps);
  await signIn();
  expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts. Please try again in a few minutes.');
  expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(deps.connect.passwordSignIn).toHaveBeenCalledTimes(1);
});

test('a refused connect maps the code to clear text, signs out the temporary session and is not retried', async () => {
  const cases = [
    [failure(409, 'CONFLICT', 'This account is already connected to a LINE account'), 'This account is already connected to a LINE account'],
    [failure(401, 'REAUTHENTICATION_REQUIRED', 'x'), 'Your sign-in is too old to connect. Please sign in again.'],
    [failure(401, 'INVALID_GRANT', 'x'), "LINE couldn't confirm it's you. Close this page and open it again from LINE."],
    [failure(403, 'FORBIDDEN', 'x'), 'This account cannot be connected to LINE.'],
    [failure(429, 'AUTH_OVERLOADED', 'x'), 'Too many attempts. Please try again in a few minutes.'],
    [failure(503, 'PROVIDER_UNAVAILABLE', 'x'), "We couldn't confirm the connection. Close this page and open it again from LINE to check."],
    [networkFailure(), "We couldn't confirm the connection. Close this page and open it again from LINE to check."]
  ];
  for (const [error, text] of cases) {
    const deps = makeDeps({ connect: { link: jest.fn(async () => { throw error; }) } });
    const view = renderLink(deps);
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    await waitFor(() => expect(deps.connect.signOut).toHaveBeenCalledWith(tempPair));
    expect(deps.connect.link).toHaveBeenCalledTimes(1);
    expect(deps.renewLineSession).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
    view.unmount();
  }
});

test('an unfinished LINE sign-in for the fresh ID token shows the timeout message and connects nothing', async () => {
  const unfinished = Object.assign(new Error('x'), { code: 'LINE_SIGN_IN_UNFINISHED' });
  const deps = makeDeps({ sdk: { freshIdToken: jest.fn(async () => { throw unfinished; }) } });
  renderLink(deps);
  await signIn();
  fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
  expect(await screen.findByRole('alert')).toHaveTextContent("LINE sign-in didn't finish. Close this page and open it again from LINE.");
  expect(deps.connect.link).not.toHaveBeenCalled();
  await waitFor(() => expect(deps.connect.signOut).toHaveBeenCalledWith(tempPair));
});

test('after linking, a safe next path continues there', async () => {
  const next = '/liff/reserve?ticket=' + 'a'.repeat(43);
  const deps = makeDeps();
  renderLink(deps, '/liff/link?next=' + encodeURIComponent(next));
  await signIn();
  fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
  expect(await screen.findByText('Reserve page')).toBeInTheDocument();
});

test('an unsafe next path is ignored (open-redirect cases)', async () => {
  const unsafe = ['https://evil.example/', '//evil.example/liff/', '/liff//evil.example', '/liff/%2F%2Fevil.example',
    '/liff/\\evil.example', '/liff/javascript:alert(1)', '/market', '/liff/../market'];
  for (const next of unsafe) {
    const deps = makeDeps();
    const view = renderLink(deps, '/liff/link?next=' + encodeURIComponent(next));
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
    await screen.findByRole('heading', { name: 'Linked' });
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'My reservations' }));
    expect(await screen.findByText('Reservations page')).toBeInTheDocument();
    view.unmount();
  }
});

test('Sign in with ASEM starts the LIFF ASEM sign-in with the safe next path', async () => {
  const next = '/liff/reservations';
  const deps = makeDeps();
  renderLink(deps, '/liff/link?next=' + encodeURIComponent(next));
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in with ASEM' }));
  await waitFor(() => expect(deps.asem.start).toHaveBeenCalledWith({ next }));
});

test('no ASEM button when ASEM sign-in is switched off', async () => {
  renderLink(makeDeps({ asem: { enabled: false } }));
  await screen.findByLabelText('Password');
  expect(screen.queryByRole('button', { name: 'Sign in with ASEM' })).toBeNull();
});

const LINE_ONLY = 'Continue with LINE only';
for (const [entry, page] of [['/liff/link', 'Reservations page'], ['/liff/link?next=/liff/reserve?ticket=abc', 'Reserve page']]) {
  test(`a person with no account can continue with LINE only from ${entry}`, async () => {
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
])('"Continue with LINE only" is not offered when the LINE %s', async (name, signInWithLine) => {
  const deps = makeDeps({ signInWithLine: jest.fn(signInWithLine) });
  renderLink(deps);
  await screen.findByLabelText('Email');
  await waitFor(() => expect(deps.signInWithLine).toHaveBeenCalled());
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(screen.queryByRole('button', { name: LINE_ONLY })).toBeNull();
});
