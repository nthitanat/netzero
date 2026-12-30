import '@testing-library/jest-dom';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import LiffReservations from './LiffReservations';
import { failure, makeDeps, networkFailure, renderPage } from '../testDeps';

const row = (id, status, title = 'Jasmine rice') => ({ reservation_id: id, status, quantity: 2, option_of_delivery: 'pickup',
  reserved_unit_price: 80, created_at: '2026-12-18T10:00:00.000Z', product: { id: 12, title }, event: null });
const CANCEL = /^ยกเลิกการจอง #/;
const confirmCancel = () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ยกเลิกการจอง' }));
const renderList = deps => renderPage(deps, <LiffReservations />, '/liff/reservations', '/liff/reservations');

test('cancel is offered only on pending rows', async () => {
  const deps = makeDeps({ api: {
    myReservations: jest.fn(async () => [row(1, 'pending'), row(2, 'confirmed'), row(3, 'cancelled')]),
    cancel: jest.fn(async () => row(1, 'cancelled'))
  } });
  renderList(deps);
  const pending = await screen.findByTestId('reservation-1');
  expect(screen.getAllByRole('button', { name: CANCEL })).toHaveLength(1);
  expect(within(screen.getByTestId('reservation-2')).queryByRole('button')).toBeNull();
  expect(within(screen.getByTestId('reservation-3')).queryByRole('button')).toBeNull();
  fireEvent.click(within(pending).getByRole('button', { name: CANCEL }));
  expect(deps.api.cancel).not.toHaveBeenCalled();
  confirmCancel();
  await waitFor(() => expect(within(screen.getByTestId('reservation-1')).getByText('ยกเลิกแล้ว')).toBeInTheDocument());
  expect(deps.api.cancel).toHaveBeenCalledWith(1);
  expect(screen.queryByRole('button', { name: CANCEL })).toBeNull();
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
  expect(await screen.findByText('ยังไม่มีการจอง')).toBeInTheDocument();
});

test('a cancel with an unknown result is not retried and offers a reload', async () => {
  const list = jest.fn().mockResolvedValueOnce([row(1, 'pending')]).mockResolvedValueOnce([row(1, 'cancelled')]);
  const deps = makeDeps({ api: { myReservations: list, cancel: jest.fn().mockRejectedValue(networkFailure()) } });
  renderList(deps);
  fireEvent.click(await screen.findByRole('button', { name: CANCEL }));
  confirmCancel();
  expect(await screen.findByText("ยังยืนยันไม่ได้ว่ายกเลิกสำเร็จหรือไม่ กรุณาโหลดใหม่เพื่อตรวจสอบ")).toBeInTheDocument();
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(deps.api.cancel).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'โหลดใหม่' }));
  expect(await screen.findByText('ยกเลิกแล้ว')).toBeInTheDocument();
  expect(deps.api.cancel).toHaveBeenCalledTimes(1);
});

test('a refused cancel shows the server message', async () => {
  const deps = makeDeps({ api: { myReservations: jest.fn(async () => [row(1, 'pending')]),
    cancel: jest.fn().mockRejectedValue(failure(409, 'CONFLICT', 'Only pending reservations can be cancelled')) } });
  renderList(deps);
  fireEvent.click(await screen.findByRole('button', { name: CANCEL }));
  confirmCancel();
  expect(await screen.findByText('การจองนี้ยกเลิกไม่ได้แล้ว เพราะไม่ได้อยู่ในสถานะรอยืนยัน')).toBeInTheDocument();
});

test('someone with only a LINE account is offered to connect a NetZero account', async () => {
  const deps = makeDeps({ api: { status: jest.fn(async () => ({ isLinked: true, maskedAccount: null, undoOffer: null })) } });
  renderList(deps);
  fireEvent.click(await screen.findByRole('link', { name: 'เชื่อมต่อ' }));
  expect(await screen.findByText('Link page')).toBeInTheDocument();
});

test.each([
  ['is already connected', async () => ({ isLinked: true, maskedAccount: 'Somchai (s***@example.com)', undoOffer: null })],
  ['could not be checked', async () => { throw networkFailure(); }]
])('no connect offer when the LINE %s, and the list still shows', async (_, status) => {
  const read = jest.fn(status);
  renderList(makeDeps({ api: { status: read } }));
  expect(await screen.findByText('ยังไม่มีการจอง')).toBeInTheDocument();
  await waitFor(() => expect(read).toHaveBeenCalled());
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(screen.queryByRole('link', { name: 'เชื่อมต่อ' })).toBeNull();
});

test('keeping the reservation sends nothing and returns focus to its cancel button', async () => {
  const deps = makeDeps({ api: { myReservations: jest.fn(async () => [row(1, 'pending')]) } });
  renderList(deps);
  const open = await screen.findByRole('button', { name: CANCEL });
  open.focus();
  fireEvent.click(open);
  expect(screen.getByRole('dialog', { name: 'ยกเลิกการจองนี้?' })).toHaveTextContent('Jasmine rice · 2 ชิ้น');
  fireEvent.click(screen.getByRole('button', { name: 'เก็บไว้' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(open).toHaveFocus();
  fireEvent.click(open);
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(deps.api.cancel).not.toHaveBeenCalled();
});

test('a double press on the confirmation sends one cancel', async () => {
  let finish;
  const deps = makeDeps({ api: { myReservations: jest.fn(async () => [row(1, 'pending')]),
    cancel: jest.fn(() => new Promise(resolve => { finish = resolve; })) } });
  renderList(deps);
  fireEvent.click(await screen.findByRole('button', { name: CANCEL }));
  confirmCancel();
  confirmCancel();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  finish(row(1, 'cancelled'));
  expect(await screen.findByText('ยกเลิกแล้ว')).toBeInTheDocument();
  expect(deps.api.cancel).toHaveBeenCalledTimes(1);
});

test('a failed cancel is explained in the bar at the bottom, in sight from any row', async () => {
  const deps = makeDeps({ api: { myReservations: jest.fn(async () => [row(1, 'pending'), row(2, 'confirmed')]),
    cancel: jest.fn().mockRejectedValue(networkFailure()) } });
  renderList(deps);
  fireEvent.click(await screen.findByRole('button', { name: CANCEL }));
  confirmCancel();
  const alert = await screen.findByRole('alert');
  expect(screen.getByTestId('reservation-2').compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
