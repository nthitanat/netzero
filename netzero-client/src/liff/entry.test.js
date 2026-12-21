import '@testing-library/jest-dom';
import { screen } from '@testing-library/react';

// Each test loads the entry in a fresh module registry, and the lazy LIFF chunk resolves from
// that same registry, so React's act is required after the reset.
async function mountEntry(path) {
  window.history.pushState({}, '', path);
  document.body.innerHTML = '<div id="root"></div>';
  const { act } = require('react');
  await act(async () => { require('../index'); });
}

beforeEach(() => {
  jest.resetModules();
  // doMock factories outlive resetModules; each test sets its own.
  ['./LiffApp', './liffSdk', './liffSession', '../contexts/AuthContext'].forEach(path => jest.dontMock(path));
  jest.doMock('../App', () => {
    const React = require('react');
    return { __esModule: true, default: () => React.createElement('div', null, 'website app') };
  });
});
afterEach(() => window.history.pushState({}, '', '/'));

test('website path renders App and never loads the LIFF bundle', async () => {
  const loaded = jest.fn();
  jest.doMock('./LiffApp', () => {
    loaded();
    return { __esModule: true, default: () => null };
  });
  await mountEntry('/');
  expect(await screen.findByText('website app')).toBeInTheDocument();
  expect(loaded).not.toHaveBeenCalled();
});

test('liff path renders LiffApp without AuthProvider', async () => {
  const AuthProvider = jest.fn(({ children }) => children);
  jest.doMock('../contexts/AuthContext', () => ({ __esModule: true, AuthProvider, useAuth: () => ({}) }));
  jest.doMock('./liffSdk', () => ({ init: jest.fn(() => Promise.resolve()) }));
  jest.doMock('./liffSession', () => ({
    signInWithLine: jest.fn(() => Promise.resolve({ status: 'signed-in' })),
    TOO_MANY_ATTEMPTS: 'Too many attempts. Please try again in a few minutes.'
  }));
  await mountEntry('/liff/');
  expect(await screen.findByTestId('liff-signed-in')).toBeInTheDocument();
  expect(screen.queryByText('website app')).toBeNull();
  expect(AuthProvider).not.toHaveBeenCalled();
});

describe('under PUBLIC_URL /netzero (development, R-22)', () => {
  let saved;
  beforeEach(() => { saved = process.env.PUBLIC_URL; process.env.PUBLIC_URL = '/netzero'; });
  afterEach(() => { process.env.PUBLIC_URL = saved; });

  test('/netzero/liff/ renders LiffApp', async () => {
    jest.doMock('./liffSdk', () => ({ init: jest.fn(() => Promise.resolve()) }));
    jest.doMock('./liffSession', () => ({
      signInWithLine: jest.fn(() => Promise.resolve({ status: 'signed-in' })),
      TOO_MANY_ATTEMPTS: 'Too many attempts. Please try again in a few minutes.'
    }));
    await mountEntry('/netzero/liff/');
    expect(await screen.findByTestId('liff-signed-in')).toBeInTheDocument();
    expect(screen.queryByText('website app')).toBeNull();
  });

  test('/netzero/ renders App and never loads the LIFF bundle', async () => {
    const loaded = jest.fn();
    jest.doMock('./LiffApp', () => { loaded(); return { __esModule: true, default: () => null }; });
    await mountEntry('/netzero/');
    expect(await screen.findByText('website app')).toBeInTheDocument();
    expect(loaded).not.toHaveBeenCalled();
  });
});
