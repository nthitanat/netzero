import '@testing-library/jest-dom';
import { fireEvent, screen } from '@testing-library/react';
import LiffReservations from './pages/LiffReservations';
import { makeDeps, networkFailure, renderPage } from './pages/testDeps';

const MASKED = 'Somchai (s***@example.com)';
const renderList = deps => renderPage(deps, <LiffReservations />, '/liff/reservations', '/liff/reservations');

test('banner shows the masked account and links to undo', async () => {
  const deps = makeDeps({ api: { status: jest.fn(async () => ({ isLinked: true, maskedAccount: MASKED,
    undoOffer: { expiresAt: '2026-12-25T10:00:00.000Z' } })) } });
  renderList(deps);
  const banner = await screen.findByTestId('liff-connect-banner');
  expect(banner).toHaveTextContent(`This LINE is connected to ${MASKED}`);
  expect(await screen.findByText('You have no reservations yet.')).toBeInTheDocument();
  expect(deps.signInWithLine.mock.invocationCallOrder[0]).toBeLessThan(deps.api.status.mock.invocationCallOrder[0]);
  fireEvent.click(screen.getByRole('link', { name: 'Not you? Undo' }));
  expect(await screen.findByText('Undo page')).toBeInTheDocument();
});

test('no banner without an open undo offer', async () => {
  const deps = makeDeps({ api: { status: jest.fn(async () => ({ isLinked: true, maskedAccount: MASKED, undoOffer: null })) } });
  renderList(deps);
  await screen.findByText('You have no reservations yet.');
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(screen.queryByTestId('liff-connect-banner')).toBeNull();
});

test('a failed status read shows no banner, keeps the page and is not retried', async () => {
  const deps = makeDeps({ api: { status: jest.fn(async () => { throw networkFailure(); }) } });
  renderList(deps);
  await screen.findByText('You have no reservations yet.');
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(screen.queryByTestId('liff-connect-banner')).toBeNull();
  expect(deps.api.status).toHaveBeenCalledTimes(1);
});

test('no banner (and no status read) before sign-in finishes for someone new', async () => {
  const deps = makeDeps({ signInWithLine: jest.fn(async () => ({ status: 'needs-account' })) });
  renderList(deps);
  await screen.findByTestId('liff-needs-account');
  expect(deps.api.status).not.toHaveBeenCalled();
});
