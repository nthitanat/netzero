import '@testing-library/jest-dom';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import SignInGate from './SignInGate';
import { failure, makeDeps, renderPage } from './pages/testDeps';

// The notice as a new person meets it: inside the sign-in gate.
const newPerson = (over = {}) => makeDeps({ signInWithLine: jest.fn(async () => ({ status: 'needs-account' })), ...over });
const renderNotice = deps => renderPage(deps, <SignInGate><p>Order form</p></SignInGate>, '/liff/start', '/liff/start');
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = async () => fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));

test('Continue works with every field left blank', async () => {
  const deps = newPerson();
  renderNotice(deps);
  await press();
  expect(await screen.findByText('Order form')).toBeInTheDocument();
  expect(deps.createLineAccount.mock.calls).toEqual([[{ phoneNumber: '', address: '', contactLineId: '' }]]);
});

test('filled details go with the new account, and the page says who sees them', async () => {
  const deps = newPerson();
  renderNotice(deps);
  expect(await screen.findByText('Sellers you order from will see your LINE name and the contact details you provide.')).toBeInTheDocument();
  type('Phone number (optional)', ' 0812345678 ');
  type('Address (optional)', '1 Main Road');
  type('Your LINE ID (optional)', 'Somchai.J');
  await press();
  await waitFor(() => expect(deps.createLineAccount).toHaveBeenCalledWith(
    { phoneNumber: '0812345678', address: '1 Main Road', contactLineId: 'somchai.j' }));
});

test('an invalid LINE ID is explained, creates nothing and keeps what was typed', async () => {
  const deps = newPerson();
  renderNotice(deps);
  await screen.findByRole('button', { name: 'Continue' });
  type('Phone number (optional)', '0812345678');
  type('Your LINE ID (optional)', 'สมชาย');
  await press();
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a LINE ID using letters, numbers, dots, dashes or underscores.');
  expect(deps.createLineAccount).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Phone number (optional)')).toHaveValue('0812345678');
  expect(screen.getByLabelText('Your LINE ID (optional)')).toHaveValue('สมชาย');
});

test('a failed create keeps what was typed', async () => {
  const deps = newPerson({ createLineAccount: jest.fn(async () => { throw failure(500, 'INTERNAL', 'x'); }) });
  renderNotice(deps);
  await screen.findByRole('button', { name: 'Continue' });
  type('Address (optional)', '1 Main Road');
  await press();
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.getByLabelText('Address (optional)')).toHaveValue('1 Main Road');
  expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
});
