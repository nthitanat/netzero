import '@testing-library/jest-dom';
import { fireEvent, screen } from '@testing-library/react';
import LiffUndo from './LiffUndo';
import { failure, makeDeps, networkFailure, renderPage } from '../testDeps';

const MASKED = 'Somchai (s***@example.com)';
const UNDO_ID = 'U'.repeat(42) + '_';
const connected = () => jest.fn(async () => ({ isLinked: true, maskedAccount: MASKED, undoOffer: { expiresAt: '2026-12-25T10:00:00.000Z' } }));
const renderUndo = (deps, entry = '/liff/undo') => renderPage(deps, <LiffUndo />, '/liff/undo', entry);

test('undo shows the result', async () => {
  const deps = makeDeps({ api: { status: connected() } });
  renderUndo(deps, '/liff/undo?change=' + UNDO_ID);
  expect(await screen.findByText(`LINE นี้เชื่อมต่อกับ ${MASKED}`)).toBeInTheDocument();
  expect(screen.getByText(/การจองที่ย้ายไปตอนเชื่อมต่อจะกลับมาที่ LINE ของคุณ/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'ยกเลิกการเชื่อมต่อ' }));
  expect(await screen.findByText(`LINE นี้ไม่ได้เชื่อมต่อกับ ${MASKED} แล้ว`)).toBeInTheDocument();
  expect(deps.connect.undo).toHaveBeenCalledWith('fresh-id-token', UNDO_ID);
  expect(deps.connect.undo).toHaveBeenCalledTimes(1);
  expect(deps.forgetLineSession).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'ยกเลิกการเชื่อมต่อ' })).toBeNull();
});

test('undo from the banner sends no id: the server undoes the newest record for this LINE', async () => {
  const deps = makeDeps({ api: { status: connected() } });
  renderUndo(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'ยกเลิกการเชื่อมต่อ' }));
  await screen.findByText(`LINE นี้ไม่ได้เชื่อมต่อกับ ${MASKED} แล้ว`);
  expect(deps.connect.undo).toHaveBeenCalledWith('fresh-id-token', undefined);
});

test('a malformed change id is refused before any call', async () => {
  for (const change of ['short', 'a'.repeat(44), 'a'.repeat(42) + '%', '']) {
    const deps = makeDeps({ api: { status: connected() } });
    const view = renderUndo(deps, '/liff/undo?change=' + encodeURIComponent(change));
    expect(await screen.findByText('ลิงก์ยกเลิกการเชื่อมต่อนี้ไม่ถูกต้อง')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ยกเลิกการเชื่อมต่อ' })).toBeNull();
    expect(deps.signInWithLine).not.toHaveBeenCalled();
    expect(deps.connect.undo).not.toHaveBeenCalled();
    view.unmount();
  }
});

test('without an id and with no open offer there is nothing to undo', async () => {
  const deps = makeDeps();
  renderUndo(deps);
  expect(await screen.findByText('ไม่มีการเชื่อมต่อล่าสุดให้ยกเลิก')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'ยกเลิกการเชื่อมต่อ' })).toBeNull();
});

test('with an id, undo works even when LINE sign-in finds no account', async () => {
  const deps = makeDeps({ signInWithLine: jest.fn(async () => ({ status: 'needs-account' })) });
  renderUndo(deps, '/liff/undo?change=' + UNDO_ID);
  fireEvent.click(await screen.findByRole('button', { name: 'ยกเลิกการเชื่อมต่อ' }));
  expect(await screen.findByText('LINE นี้ไม่ได้เชื่อมต่อกับ บัญชี NetZero แล้ว')).toBeInTheDocument();
  expect(deps.createLineAccount).not.toHaveBeenCalled();
});

test('a refused undo maps the code to clear text and is not retried', async () => {
  const cases = [
    [failure(401, 'INVALID_GRANT', 'x'), 'ลิงก์นี้ใช้กับ LINE นี้ไม่ได้'],
    [failure(410, 'ATTEMPT_EXPIRED', 'x'), 'เลยกำหนด 7 วันสำหรับยกเลิกการเชื่อมต่อนี้แล้ว'],
    [failure(409, 'CONFLICT', 'x'), 'การเชื่อมต่อนี้ถูกยกเลิกหรือเปลี่ยนไปแล้ว'],
    [failure(429, 'AUTH_OVERLOADED', 'x'), 'ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่'],
    [networkFailure(), "ยังยืนยันการยกเลิกการเชื่อมต่อไม่ได้ กรุณาปิดหน้านี้แล้วเปิดใหม่จาก LINE เพื่อตรวจสอบ"],
    [Object.assign(new Error('x'), { code: 'LINE_SIGN_IN_UNFINISHED' }), "เข้าสู่ระบบด้วย LINE ไม่สำเร็จ กรุณาปิดหน้านี้แล้วเปิดใหม่จาก LINE"]
  ];
  for (const [error, text] of cases) {
    const fromSdk = error.code === 'LINE_SIGN_IN_UNFINISHED';
    const deps = makeDeps({ api: { status: connected() },
      sdk: fromSdk ? { freshIdToken: jest.fn(async () => { throw error; }) } : {},
      connect: fromSdk ? {} : { undo: jest.fn(async () => { throw error; }) } });
    const view = renderUndo(deps, '/liff/undo?change=' + UNDO_ID);
    fireEvent.click(await screen.findByRole('button', { name: 'ยกเลิกการเชื่อมต่อ' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(deps.connect.undo).toHaveBeenCalledTimes(fromSdk ? 0 : 1);
    expect(screen.queryByRole('button', { name: 'ยกเลิกการเชื่อมต่อ' })).toBeNull();
    view.unmount();
  }
});
