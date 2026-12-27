import '@testing-library/jest-dom';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import LiffReservations from './LiffReservations';
import { failure, makeDeps, networkFailure, renderPage } from './testDeps';

const row = (id, status, title = 'Jasmine rice') => ({ reservation_id: id, status, quantity: 2, option_of_delivery: 'pickup',
  reserved_unit_price: 80, created_at: '2026-12-18T10:00:00.000Z', product: { id: 12, title }, event: null });
const renderList = deps => renderPage(deps, <LiffReservations />, '/liff/reservations', '/liff/reservations');

test('cancel is offered only on pending rows', async () => {
  const deps = makeDeps({ api: {
    myReservations: jest.fn(async () => [row(1, 'pending'), row(2, 'confirmed'), row(3, 'cancelled')]),
    cancel: jest.fn(async () => row(1, 'cancelled'))
  } });
  renderList(deps);
  const pending = await screen.findByTestId('reservation-1');
  expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
  expect(within(screen.getByTestId('reservation-2')).queryByRole('button')).toBeNull();
  expect(within(screen.getByTestId('reservation-3')).queryByRole('button')).toBeNull();
  fireEvent.click(within(pending).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(within(screen.getByTestId('reservation-1')).getByText('Cancelled')).toBeInTheDocument());
  expect(deps.api.cancel).toHaveBeenCalledWith(1);
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  expect(deps.signInWithLine).toHaveBeenCalledTimes(1);
});

test('the list signs in first and renders product text as text', async () => {
  const title = '<script>window.hacked = true</script>Rice';
  const deps = makeDeps({ api: { myReservations: jest.fn(async () => [row(5, 'pending', title)]) } });
  const { container } = renderList(deps);
  expect(await screen.findByText(title)).toBeInTheDocument();
  expect(container.querySelector('script')).toBeNull();
  expect(deps.signInWithLine.mock.invocationCallOrder[0]).toBeLessThan(deps.api.myReservations.mock.invocationCallOrder[0]);
});

test('an empty list says so', async () => {
  renderList(makeDeps());
  expect(await screen.findByText('You have no reservations yet.')).toBeInTheDocument();
});

test('a cancel with an unknown result is not retried and offers a reload', async () => {
  const list = jest.fn().mockResolvedValueOnce([row(1, 'pending')]).mockResolvedValueOnce([row(1, 'cancelled')]);
  const deps = makeDeps({ api: { myReservations: list, cancel: jest.fn().mockRejectedValue(networkFailure()) } });
  renderList(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  expect(await screen.findByText("We couldn't confirm the cancellation. Reload to check.")).toBeInTheDocument();
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(deps.api.cancel).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
  expect(await screen.findByText('Cancelled')).toBeInTheDocument();
  expect(deps.api.cancel).toHaveBeenCalledTimes(1);
});

test('a refused cancel shows the server message', async () => {
  const deps = makeDeps({ api: { myReservations: jest.fn(async () => [row(1, 'pending')]),
    cancel: jest.fn().mockRejectedValue(failure(409, 'CONFLICT', 'Only pending reservations can be cancelled')) } });
  renderList(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  expect(await screen.findByText('Only pending reservations can be cancelled')).toBeInTheDocument();
});

test('someone with only a LINE account is offered to connect a NetZero account', async () => {
  const deps = makeDeps({ api: { status: jest.fn(async () => ({ isLinked: true, maskedAccount: null, undoOffer: null })) } });
  renderList(deps);
  fireEvent.click(await screen.findByRole('link', { name: 'Connect it to this LINE' }));
  expect(await screen.findByText('Link page')).toBeInTheDocument();
});

test.each([
  ['is already connected', async () => ({ isLinked: true, maskedAccount: 'Somchai (s***@example.com)', undoOffer: null })],
  ['could not be checked', async () => { throw networkFailure(); }]
])('no connect offer when the LINE %s, and the list still shows', async (_, status) => {
  const read = jest.fn(status);
  renderList(makeDeps({ api: { status: read } }));
  expect(await screen.findByText('You have no reservations yet.')).toBeInTheDocument();
  await waitFor(() => expect(read).toHaveBeenCalled());
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(screen.queryByRole('link', { name: 'Connect it to this LINE' })).toBeNull();
});
