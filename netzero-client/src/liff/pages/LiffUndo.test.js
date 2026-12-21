import '@testing-library/jest-dom';
import { fireEvent, screen } from '@testing-library/react';
import LiffUndo from './LiffUndo';
import { failure, makeDeps, networkFailure, renderPage } from './testDeps';

const MASKED = 'Somchai (s***@example.com)';
const UNDO_ID = 'U'.repeat(42) + '_';
const connected = () => jest.fn(async () => ({ isLinked: true, maskedAccount: MASKED, undoOffer: { expiresAt: '2026-12-25T10:00:00.000Z' } }));
const renderUndo = (deps, entry = '/liff/undo') => renderPage(deps, <LiffUndo />, '/liff/undo', entry);

test('undo shows the result', async () => {
  const deps = makeDeps({ api: { status: connected() } });
  renderUndo(deps, '/liff/undo?change=' + UNDO_ID);
  expect(await screen.findByText(`This LINE is connected to ${MASKED}.`)).toBeInTheDocument();
  expect(screen.getByText(/Orders that moved to that account when you connected go back to your LINE account/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(await screen.findByText(`Undone. This LINE is no longer connected to ${MASKED}.`)).toBeInTheDocument();
  expect(deps.connect.undo).toHaveBeenCalledWith('fresh-id-token', UNDO_ID);
  expect(deps.connect.undo).toHaveBeenCalledTimes(1);
  expect(deps.forgetLineSession).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

test('undo from the banner sends no id: the server undoes the newest record for this LINE', async () => {
  const deps = makeDeps({ api: { status: connected() } });
  renderUndo(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await screen.findByText(`Undone. This LINE is no longer connected to ${MASKED}.`);
  expect(deps.connect.undo).toHaveBeenCalledWith('fresh-id-token', undefined);
});

test('a malformed change id is refused before any call', async () => {
  for (const change of ['short', 'a'.repeat(44), 'a'.repeat(42) + '%', '']) {
    const deps = makeDeps({ api: { status: connected() } });
    const view = renderUndo(deps, '/liff/undo?change=' + encodeURIComponent(change));
    expect(await screen.findByText('This undo link is not valid.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(deps.signInWithLine).not.toHaveBeenCalled();
    expect(deps.connect.undo).not.toHaveBeenCalled();
    view.unmount();
  }
});

test('without an id and with no open offer there is nothing to undo', async () => {
  const deps = makeDeps();
  renderUndo(deps);
  expect(await screen.findByText('There is no recent connection to undo.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

test('with an id, undo works even when LINE sign-in finds no account', async () => {
  const deps = makeDeps({ signInWithLine: jest.fn(async () => ({ status: 'needs-account' })) });
  renderUndo(deps, '/liff/undo?change=' + UNDO_ID);
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  expect(await screen.findByText('Undone. This LINE is no longer connected to that account.')).toBeInTheDocument();
  expect(deps.createLineAccount).not.toHaveBeenCalled();
});

test('a refused undo maps the code to clear text and is not retried', async () => {
  const cases = [
    [failure(401, 'INVALID_GRANT', 'x'), 'This undo link is not valid for this LINE account.'],
    [failure(410, 'ATTEMPT_EXPIRED', 'x'), 'The 7 days to undo this connection have passed.'],
    [failure(409, 'CONFLICT', 'x'), 'This connection was already undone or has changed since.'],
    [failure(429, 'AUTH_OVERLOADED', 'x'), 'Too many attempts. Please try again in a few minutes.'],
    [networkFailure(), "We couldn't confirm the undo. Close this page and open it again from LINE to check."],
    [Object.assign(new Error('x'), { code: 'LINE_SIGN_IN_UNFINISHED' }), "LINE sign-in didn't finish. Close this page and open it again from LINE."]
  ];
  for (const [error, text] of cases) {
    const fromSdk = error.code === 'LINE_SIGN_IN_UNFINISHED';
    const deps = makeDeps({ api: { status: connected() },
      sdk: fromSdk ? { freshIdToken: jest.fn(async () => { throw error; }) } : {},
      connect: fromSdk ? {} : { undo: jest.fn(async () => { throw error; }) } });
    const view = renderUndo(deps, '/liff/undo?change=' + UNDO_ID);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(deps.connect.undo).toHaveBeenCalledTimes(fromSdk ? 0 : 1);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    view.unmount();
  }
});
