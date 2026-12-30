import '@testing-library/jest-dom';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import SignInGate from './SignInGate';
import { failure, makeDeps, renderPage } from '../../pages/testDeps';

// Someone new, as they meet the page: inside the sign-in gate.
const newPerson = (over = {}) => makeDeps({ signInWithLine: jest.fn(async () => ({ status: 'needs-account' })), ...over });
const ENTRY = '/liff/start?ticket=abc';
const renderGate = deps => renderPage(deps, <SignInGate><p>Order form</p></SignInGate>, '/liff/start', ENTRY);
const CREATE = 'สร้างบัญชีใหม่ด้วยไลน์นี้เลย';
const press = async name => fireEvent.click(await screen.findByRole('button', { name }));
const type = (label, value) => fireEvent.change(screen.getByLabelText(label + ' (ไม่บังคับ)'), { target: { value } });

test('someone new chooses between three accounts, and nothing is created before they press', async () => {
  const deps = newPerson();
  renderGate(deps);
  await screen.findByRole('button', { name: CREATE });
  expect(screen.getAllByRole('button').map(button => button.textContent))
    .toEqual([CREATE, 'เป็นสมาชิก NetZero อยู่แล้ว', 'เป็นสมาชิก ASEMLLLHUB อยู่แล้ว']);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(deps.createLineAccount).not.toHaveBeenCalled();
});

test('a new account is created first, then the details page asks for address, phone and LINE ID', async () => {
  const deps = newPerson();
  renderGate(deps);
  await press(CREATE);
  expect(await screen.findByLabelText('ที่อยู่จัดส่ง (ไม่บังคับ)')).toBeInTheDocument();
  expect(deps.createLineAccount.mock.calls).toEqual([[]]);
  expect(screen.getByText('ผู้ขายจะเห็นชื่อ LINE และข้อมูลติดต่อที่คุณให้ไว้')).toBeInTheDocument();
  expect(screen.queryByText('Order form')).toBeNull();
  type('เบอร์โทรศัพท์', ' 0812345678 ');
  type('ที่อยู่จัดส่ง', '1 Main Road');
  type('LINE ID', 'Somchai.J');
  await press('ดำเนินการต่อ');
  expect(await screen.findByText('Order form')).toBeInTheDocument();
  expect(deps.api.saveContact.mock.calls).toEqual([[{ phoneNumber: '0812345678', address: '1 Main Road', contactLineId: 'somchai.j' }]]);
});

test('every detail may stay blank, and then nothing is saved', async () => {
  const deps = newPerson();
  renderGate(deps);
  await press(CREATE);
  await press('ดำเนินการต่อ');
  expect(await screen.findByText('Order form')).toBeInTheDocument();
  expect(deps.api.saveContact).not.toHaveBeenCalled();
});

test('an invalid LINE ID is explained, saves nothing and keeps what was typed', async () => {
  const deps = newPerson();
  renderGate(deps);
  await press(CREATE);
  await screen.findByRole('button', { name: 'ดำเนินการต่อ' });
  type('LINE ID', 'สมชาย');
  await press('ดำเนินการต่อ');
  expect(await screen.findByRole('alert')).toHaveTextContent('LINE ID ใช้ได้เฉพาะตัวอักษรอังกฤษ');
  expect(screen.getByLabelText('LINE ID (ไม่บังคับ)')).toHaveValue('สมชาย');
  expect(deps.api.saveContact).not.toHaveBeenCalled();
});

test('when the details cannot be saved, the person keeps what they typed and can skip', async () => {
  const deps = newPerson({ api: { saveContact: jest.fn().mockRejectedValue(failure(500, 'INTERNAL', 'x')) } });
  renderGate(deps);
  await press(CREATE);
  await screen.findByRole('button', { name: 'ดำเนินการต่อ' });
  type('ที่อยู่จัดส่ง', '1 Main Road');
  await press('ดำเนินการต่อ');
  expect(await screen.findByRole('alert')).toHaveTextContent('บันทึกข้อมูลไม่สำเร็จ กรุณาลองใหม่');
  expect(screen.getByLabelText('ที่อยู่จัดส่ง (ไม่บังคับ)')).toHaveValue('1 Main Road');
  await press('ข้ามไปก่อน');
  expect(await screen.findByText('Order form')).toBeInTheDocument();
  expect(deps.createLineAccount).toHaveBeenCalledTimes(1);
});

test('a double press creates one account', async () => {
  const deps = newPerson();
  renderGate(deps);
  const create = await screen.findByRole('button', { name: CREATE });
  fireEvent.click(create);
  fireEvent.click(create);
  await screen.findByRole('button', { name: 'ดำเนินการต่อ' });
  expect(deps.createLineAccount).toHaveBeenCalledTimes(1);
});

test('a failed create offers the choices again', async () => {
  const deps = newPerson({ createLineAccount: jest.fn(async () => { throw failure(500, 'INTERNAL', 'x'); }) });
  renderGate(deps);
  await press(CREATE);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: CREATE })).toBeEnabled();
});

test('a 429 on create takes the choices away', async () => {
  const deps = newPerson({ createLineAccount: jest.fn(async () => { throw failure(429, 'AUTH_OVERLOADED', 'x'); }) });
  renderGate(deps);
  await press(CREATE);
  expect(await screen.findByTestId('liff-error')).toHaveTextContent('ลองหลายครั้งเกินไป');
  expect(screen.queryByRole('button', { name: CREATE })).toBeNull();
});

test('a NetZero member goes to the link page without a new account', async () => {
  const deps = newPerson();
  renderGate(deps);
  await press('เป็นสมาชิก NetZero อยู่แล้ว');
  expect(await screen.findByText('Link page')).toBeInTheDocument();
  expect(deps.createLineAccount).not.toHaveBeenCalled();
});

test('an ASEMLLLHUB member goes straight to that sign-in and comes back to this page', async () => {
  const deps = newPerson();
  renderGate(deps);
  await press('เป็นสมาชิก ASEMLLLHUB อยู่แล้ว');
  await waitFor(() => expect(deps.asem.start.mock.calls).toEqual([[{ next: ENTRY }]]));
  expect(deps.createLineAccount).not.toHaveBeenCalled();
});

test('when ASEMLLLHUB sign-in cannot open, the choices stay with an explanation', async () => {
  const deps = newPerson({ asem: { start: jest.fn(async () => { throw new Error('x'); }) } });
  renderGate(deps);
  await press('เป็นสมาชิก ASEMLLLHUB อยู่แล้ว');
  expect(await screen.findByRole('alert')).toHaveTextContent('เปิดหน้าเข้าสู่ระบบ ASEMLLLHUB ไม่ได้');
  expect(screen.getByRole('button', { name: CREATE })).toBeEnabled();
});

test('the ASEMLLLHUB choice is hidden while that sign-in is switched off', async () => {
  renderGate(newPerson({ asem: { enabled: false } }));
  await screen.findByRole('button', { name: CREATE });
  expect(screen.queryByRole('button', { name: /ASEMLLLHUB/ })).toBeNull();
});

test('coming back from ASEMLLLHUB to a page the browser kept lets the person choose again', async () => {
  const deps = newPerson();
  renderGate(deps);
  await press('เป็นสมาชิก ASEMLLLHUB อยู่แล้ว');
  expect(screen.getByRole('button', { name: CREATE })).toBeDisabled();
  fireEvent(window, Object.assign(new Event('pageshow'), { persisted: true }));
  await waitFor(() => expect(screen.getByRole('button', { name: CREATE })).toBeEnabled());
});

test('when the account was created but the answer was lost, pressing again signs in and asks for the details', async () => {
  const signInWithLine = jest.fn().mockResolvedValueOnce({ status: 'needs-account' }).mockResolvedValue({ status: 'signed-in' });
  const createLineAccount = jest.fn().mockRejectedValueOnce(new Error('timeout'))
    .mockRejectedValue(failure(409, 'CONFLICT', 'This LINE account already has a NetZero account'));
  renderGate(newPerson({ signInWithLine, createLineAccount }));
  await press(CREATE);
  await screen.findByRole('alert');
  await press(CREATE);
  expect(await screen.findByLabelText('ที่อยู่จัดส่ง (ไม่บังคับ)')).toBeInTheDocument();
});
