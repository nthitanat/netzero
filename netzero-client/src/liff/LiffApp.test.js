import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import LiffApp from './LiffApp';
import * as liffSdk from './liffSdk';
import { signInWithLine, TOO_MANY_ATTEMPTS } from './liffSession';

jest.mock('./liffSdk', () => ({ init: jest.fn(() => Promise.resolve()) }));
jest.mock('./liffSession', () => ({
  signInWithLine: jest.fn(),
  TOO_MANY_ATTEMPTS: 'Too many attempts. Please try again in a few minutes.'
}));

beforeEach(() => {
  liffSdk.init.mockResolvedValue(undefined);
  window.history.pushState({}, '', '/liff/');
});
afterAll(() => window.history.pushState({}, '', '/'));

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
