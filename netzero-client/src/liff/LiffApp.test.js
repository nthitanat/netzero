import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import LiffApp from './LiffApp';
import * as liffSdk from './liffSdk';
import { signInWithLine, TOO_MANY_ATTEMPTS } from './liffSession';

jest.mock('./liffSdk', () => ({ init: jest.fn(() => Promise.resolve()), idToken: jest.fn() }));
jest.mock('./liffApi', () => ({ liffApi: { checkTicket: jest.fn(), status: jest.fn(() => Promise.resolve({ undoOffer: null })) } }));
jest.mock('./liffAsem', () => ({ liffAsem: { enabled: false, start: jest.fn(), complete: jest.fn() } }));
jest.mock('./liffSession', () => ({
  signInWithLine: jest.fn(),
  TOO_MANY_ATTEMPTS: 'Too many attempts. Please try again in a few minutes.'
}));

beforeEach(() => {
  liffSdk.init.mockResolvedValue(undefined);
  window.history.pushState({}, '', '/liff/');
});
afterAll(() => window.history.pushState({}, '', '/'));

test('the reserve route checks the order ticket before any LINE sign-in', async () => {
  const { liffApi } = require('./liffApi');
  liffSdk.idToken.mockResolvedValue('line-id-token');
  liffApi.checkTicket.mockRejectedValue({ response: { status: 410, data: { code: 'ORDER_TICKET_EXPIRED' } } });
  window.history.pushState({}, '', '/liff/#/liff/reserve?ticket=' + 'a'.repeat(43));
  render(<LiffApp />);
  expect(await screen.findByText('This order form has expired. Ask the bot again.')).toBeInTheDocument();
  expect(liffApi.checkTicket).toHaveBeenCalledWith('a'.repeat(43), 'line-id-token');
  expect(signInWithLine).not.toHaveBeenCalled();
});

test('refuses to start outside /liff/', async () => {
  window.history.pushState({}, '', '/');
  render(<LiffApp />);
  expect(screen.getByText('Open this page from LINE')).toBeInTheDocument();
  expect(liffSdk.init).not.toHaveBeenCalled();
  expect(signInWithLine).not.toHaveBeenCalled();
});

test('signs in with LINE on open', async () => {
  signInWithLine.mockResolvedValue({ status: 'signed-in' });
  render(<LiffApp />);
  expect(await screen.findByTestId('liff-signed-in')).toBeInTheDocument();
  expect(liffSdk.init).toHaveBeenCalledWith(process.env.REACT_APP_LINE_LIFF_ID);
});

test('shows the account notice when LINE has no account yet', async () => {
  signInWithLine.mockResolvedValue({ status: 'needs-account' });
  render(<LiffApp />);
  expect(await screen.findByTestId('liff-needs-account')).toBeInTheDocument();
});

test('a 429 shows the wait message and is not retried', async () => {
  signInWithLine.mockRejectedValue(Object.assign(new Error(TOO_MANY_ATTEMPTS), { code: 'AUTH_OVERLOADED' }));
  render(<LiffApp />);
  expect(await screen.findByText(TOO_MANY_ATTEMPTS)).toBeInTheDocument();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(signInWithLine).toHaveBeenCalledTimes(1);
});

test('the undo route refuses a malformed change id before any sign-in', async () => {
  window.history.pushState({}, '', '/liff/#/liff/undo?change=bad');
  render(<LiffApp />);
  expect(await screen.findByText('This undo link is not valid.')).toBeInTheDocument();
  expect(signInWithLine).not.toHaveBeenCalled();
});

test('the ASEM return route completes ASEM sign-in inside LIFF', async () => {
  const { liffAsem } = require('./liffAsem');
  liffAsem.complete.mockReturnValue(new Promise(() => {}));
  signInWithLine.mockResolvedValue({ status: 'needs-account' });
  window.history.pushState({}, '', '/liff/#/auth/asem-complete?code=' + 'c'.repeat(43) + '&state=' + 's'.repeat(43));
  render(<LiffApp />);
  expect(await screen.findByText('Completing ASEM sign-in…')).toBeInTheDocument();
  expect(liffAsem.complete).toHaveBeenCalledWith({ code: 'c'.repeat(43), state: 's'.repeat(43) });
});

test('the link route shows the sign-in form', async () => {
  signInWithLine.mockResolvedValue({ status: 'needs-account' });
  window.history.pushState({}, '', '/liff/#/liff/link');
  render(<LiffApp />);
  expect(await screen.findByLabelText('Password')).toBeInTheDocument();
});

test('starts under /netzero/liff/ when PUBLIC_URL is /netzero, and refuses /netzero/ (R-22)', async () => {
  const saved = process.env.PUBLIC_URL;
  try {
    process.env.PUBLIC_URL = '/netzero';
    signInWithLine.mockResolvedValue({ status: 'signed-in' });
    window.history.pushState({}, '', '/netzero/liff/');
    const { unmount } = render(<LiffApp />);
    expect(await screen.findByTestId('liff-signed-in')).toBeInTheDocument();
    unmount();
    window.history.pushState({}, '', '/netzero/');
    render(<LiffApp />);
    expect(screen.getByText('Open this page from LINE')).toBeInTheDocument();
  } finally {
    process.env.PUBLIC_URL = saved;
  }
});

// LINE messages open https://liff.line.me/<liffId>#/liff/reserve?ticket=… (server Task 13). LINE
// normally hands the path over in liff.state and liff.init() moves the page there; Task 19
// confirms LINE's exact behaviour on a phone. Either way the page lands on the hash route.
describe('landing on the hash route from a LIFF URL', () => {
  const ticket = 'a'.repeat(43);
  const expectReserve = async () => {
    const { liffApi } = require('./liffApi');
    liffSdk.idToken.mockResolvedValue('line-id-token');
    liffApi.checkTicket.mockRejectedValue({ response: { status: 410, data: { code: 'ORDER_TICKET_EXPIRED' } } });
    render(<LiffApp />);
    expect(await screen.findByText('This order form has expired. Ask the bot again.')).toBeInTheDocument();
    expect(liffApi.checkTicket).toHaveBeenCalledWith(ticket, 'line-id-token');
  };

  test('init already moved the page to the hash route', async () => {
    liffSdk.init.mockImplementation(async () => {
      window.history.replaceState(null, '', '/liff/#/liff/reserve?ticket=' + ticket);
    });
    window.history.pushState({}, '', '/liff/?liff.state=' + encodeURIComponent('/#/liff/reserve?ticket=' + ticket));
    await expectReserve();
  });

  test('the hash route is already in the URL', async () => {
    window.history.pushState({}, '', '/liff/#/liff/reserve?ticket=' + ticket);
    await expectReserve();
  });

  for (const state of ['/#/liff/reserve?ticket=' + ticket, '#/liff/reserve?ticket=' + ticket]) {
    test(`init left liff.state=${encodeURIComponent(state).slice(0, 24)}… in the query`, async () => {
      window.history.pushState({}, '', '/liff/?liff.state=' + encodeURIComponent(state));
      await expectReserve();
      expect(window.location.hash).toBe('#/liff/reserve?ticket=' + ticket);
      expect(window.location.search).toBe('');
    });
  }

  test('a liff.state outside the LIFF routes is ignored', async () => {
    signInWithLine.mockResolvedValue({ status: 'signed-in' });
    window.history.pushState({}, '', '/liff/?liff.state=' + encodeURIComponent('https://evil.example/#/liff/link'));
    render(<LiffApp />);
    expect(await screen.findByTestId('liff-signed-in')).toBeInTheDocument();
    expect(window.location.hash).toBe('');
  });
});
