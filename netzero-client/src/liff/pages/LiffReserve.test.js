import '@testing-library/jest-dom';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import LiffReserve from './LiffReserve';
import { failure, makeDeps, me, networkFailure, product, renderPage, TICKET } from './testDeps';

const NOT_YOURS = 'This order form was made for someone else. Tag the bot to get your own.';
const EXPIRED = 'This order form has expired. Ask the bot again.';
const PRICE_CHANGED = 'The product price changed. Reload the product before reserving.';
const UNFINISHED = "LINE sign-in didn't finish. Close this page and open it again from LINE.";
const settle = () => new Promise(resolve => setTimeout(resolve, 30));
const renderReserve = (deps, entry = '/liff/reserve?ticket=' + TICKET) =>
  renderPage(deps, <LiffReserve />, '/liff/reserve', entry);

test(`someone else's ticket shows only "${NOT_YOURS}"`, async () => {
  const deps = makeDeps({ api: { checkTicket: jest.fn().mockRejectedValue(failure(403, 'ORDER_TICKET_NOT_YOURS', NOT_YOURS)) } });
  const { container } = renderReserve(deps);
  expect(await screen.findByText(NOT_YOURS)).toBeInTheDocument();
  await settle();
  expect(deps.api.checkTicket).toHaveBeenCalledWith(TICKET, 'line-id-token');
  expect(deps.signInWithLine).not.toHaveBeenCalled();
  expect(deps.api.product).not.toHaveBeenCalled();
  expect(screen.queryByRole('button')).toBeNull();
  expect(container.textContent).toBe(NOT_YOURS);
});

test(`expired ticket shows "${EXPIRED}"`, async () => {
  const deps = makeDeps({ api: { checkTicket: jest.fn().mockRejectedValue(failure(410, 'ORDER_TICKET_EXPIRED', 'x')) } });
  renderReserve(deps);
  expect(await screen.findByText(EXPIRED)).toBeInTheDocument();
  await settle();
  expect(deps.signInWithLine).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Reserve' })).toBeNull();
});

test('a missing ticket says the form expired without any call', async () => {
  const deps = makeDeps();
  renderReserve(deps, '/liff/reserve');
  expect(await screen.findByText(EXPIRED)).toBeInTheDocument();
  expect(deps.api.checkTicket).not.toHaveBeenCalled();
  expect(deps.signInWithLine).not.toHaveBeenCalled();
});

test('the ticket check happens before LINE sign-in', async () => {
  const deps = makeDeps();
  renderReserve(deps);
  expect(await screen.findByRole('button', { name: 'Reserve' })).toBeInTheDocument();
  expect(deps.order.slice(0, 3)).toEqual(['check', 'sign-in', 'product']);
});

test('new person sees the notice before any account is created', async () => {
  const deps = makeDeps({ signInWithLine: jest.fn(async () => ({ status: 'needs-account' })) });
  renderReserve(deps);
  expect(await screen.findByText("We'll create a NetZero buyer account for your LINE")).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'I already have an account' })).toBeInTheDocument();
  await settle();
  expect(deps.createLineAccount).not.toHaveBeenCalled();
  expect(deps.api.product).not.toHaveBeenCalled();
  expect(deps.api.reserve).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByRole('button', { name: 'Reserve' })).toBeInTheDocument();
  expect(deps.createLineAccount).toHaveBeenCalledTimes(1);
});

test('"I already have an account" goes to the link page without creating an account', async () => {
  const deps = makeDeps({ signInWithLine: jest.fn(async () => ({ status: 'needs-account' })) });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'I already have an account' }));
  expect(await screen.findByText('Link page')).toBeInTheDocument();
  expect(deps.createLineAccount).not.toHaveBeenCalled();
});

test('product text renders as text', async () => {
  const title = '<script>window.hacked = true</script><b>Rice</b>';
  const description = '<img src=x onerror="window.hacked = true">';
  const deps = makeDeps({ api: { product: jest.fn(async () => ({ ...product, title, description })) } });
  const { container } = renderReserve(deps);
  expect(await screen.findByText(title)).toBeInTheDocument();
  expect(screen.getByText(description)).toBeInTheDocument();
  expect(container.querySelector('script')).toBeNull();
  expect(container.querySelector('b')).toBeNull();
  expect(container.querySelector('img[onerror]')).toBeNull();
  expect(window.hacked).toBeUndefined();
});

test('reserving from a group sends the ticket, the listed price and the delivery details, posts a note and closes', async () => {
  const deps = makeDeps({ sdk: { context: jest.fn(() => ({ type: 'group' })) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Reserve' }));
  await waitFor(() => expect(deps.sdk.close).toHaveBeenCalledTimes(1));
  expect(deps.api.reserve).toHaveBeenCalledWith({
    product_id: 12, quantity: 2, reserved_unit_price: 80, option_of_delivery: 'delivery',
    shipping_address: me.address, pickup_date: null, event_id: null, order_ticket_id: TICKET
  });
  expect(deps.sdk.sendMessages).toHaveBeenCalledWith([{ type: 'text', text: 'Reserved 2 × Jasmine rice, #99' }]);
  expect(deps.api.saveContact).not.toHaveBeenCalled();
});

// A note in a 1:1 chat would start an AI turn (ruling R-25), so it is posted only in a group or a
// room (the server ignores rooms, R-20, so a note there is harmless).
test('reserving from a room posts the note', async () => {
  const deps = makeDeps({ sdk: { context: jest.fn(() => ({ type: 'room' })) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Reserve' }));
  await waitFor(() => expect(deps.sdk.close).toHaveBeenCalledTimes(1));
  expect(deps.sdk.sendMessages).toHaveBeenCalledTimes(1);
});

for (const context of [{ type: 'utou' }, { type: 'none' }, { type: 'external' }, null, undefined]) {
  test(`reserving from context ${JSON.stringify(context)} closes without a note`, async () => {
    const deps = makeDeps({ sdk: { context: jest.fn(() => context) } });
    renderReserve(deps);
    fireEvent.click(await screen.findByRole('button', { name: 'Reserve' }));
    await waitFor(() => expect(deps.sdk.close).toHaveBeenCalledTimes(1));
    expect(deps.api.reserve).toHaveBeenCalledTimes(1);
    expect(deps.sdk.sendMessages).not.toHaveBeenCalled();
  });
}

test('a context lookup that throws closes without a note', async () => {
  const deps = makeDeps({ sdk: { context: jest.fn(() => { throw new Error('not ready'); }) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Reserve' }));
  await waitFor(() => expect(deps.sdk.close).toHaveBeenCalledTimes(1));
  expect(deps.sdk.sendMessages).not.toHaveBeenCalled();
});

test('outside a LINE chat the result is shown and no note is posted', async () => {
  const deps = makeDeps({ sdk: { isInClient: jest.fn(() => false) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Reserve' }));
  expect(await screen.findByText('Reserved 2 × Jasmine rice, #99')).toBeInTheDocument();
  expect(deps.sdk.sendMessages).not.toHaveBeenCalled();
});

test('a new phone number and address are saved for next time before reserving', async () => {
  const deps = makeDeps();
  renderReserve(deps);
  fireEvent.change(await screen.findByLabelText('Phone number'), { target: { value: '0899999999' } });
  fireEvent.change(screen.getByLabelText('Delivery address'), { target: { value: '9 New Road, Chiang Mai 50000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
  await waitFor(() => expect(deps.api.reserve).toHaveBeenCalledTimes(1));
  expect(deps.api.saveContact).toHaveBeenCalledWith({ phoneNumber: '0899999999', address: '9 New Road, Chiang Mai 50000' });
  expect(deps.api.saveContact.mock.invocationCallOrder[0]).toBeLessThan(deps.api.reserve.mock.invocationCallOrder[0]);
  expect(deps.api.reserve.mock.calls[0][0].shipping_address).toBe('9 New Road, Chiang Mai 50000');
});

test('the quantity is bounded by stock', async () => {
  const deps = makeDeps({ api: { checkTicket: jest.fn(async () => ({ productId: 12, quantity: 9, expiresAt: 'x' })) } });
  renderReserve(deps);
  const quantity = await screen.findByLabelText('Quantity');
  expect(quantity).toHaveValue(4);
  expect(quantity).toHaveAttribute('max', '4');
  fireEvent.change(quantity, { target: { value: '7' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
  expect(await screen.findByText('Choose a quantity from 1 to 4.')).toBeInTheDocument();
  expect(deps.api.reserve).not.toHaveBeenCalled();
});

test('an event pickup uses the event stock and still sends the listed price', async () => {
  const events = [{ event_id: 3, event_title: 'Green fair', stock_quantity: 1, event_price: 70, event_product_status: 'confirmed' },
    { event_id: 4, event_title: 'Draft fair', stock_quantity: 9, event_price: 70, event_product_status: 'pending' }];
  const deps = makeDeps({ api: { productEvents: jest.fn(async () => events) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByLabelText('At an event'));
  expect(screen.queryByRole('option', { name: /Draft fair/ })).toBeNull();
  fireEvent.change(screen.getByLabelText('Event'), { target: { value: '3' } });
  expect(screen.getByLabelText('Quantity')).toHaveValue(1);
  fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
  await waitFor(() => expect(deps.api.reserve).toHaveBeenCalledTimes(1));
  expect(deps.api.reserve.mock.calls[0][0]).toMatchObject({ option_of_delivery: 'event', event_id: 3, quantity: 1,
    reserved_unit_price: 80, shipping_address: null, pickup_date: null });
});

test('pickup needs a date', async () => {
  const deps = makeDeps();
  renderReserve(deps);
  fireEvent.click(await screen.findByLabelText('Pickup'));
  fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
  expect(await screen.findByText('Choose a pickup date.')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Pickup date'), { target: { value: '2099-01-02' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
  await waitFor(() => expect(deps.api.reserve).toHaveBeenCalledTimes(1));
  expect(deps.api.reserve.mock.calls[0][0]).toMatchObject({ option_of_delivery: 'pickup', pickup_date: '2099-01-02',
    shipping_address: null, event_id: null });
});

test('a failed reserve is not retried', async () => {
  const deps = makeDeps({ api: { reserve: jest.fn().mockRejectedValue(networkFailure()) } });
  renderReserve(deps);
  const reserve = await screen.findByRole('button', { name: 'Reserve' });
  fireEvent.click(reserve);
  expect(await screen.findByText(/Check My reservations/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'My reservations' })).toBeInTheDocument();
  expect(reserve).toBeDisabled();
  fireEvent.click(reserve);
  await settle();
  expect(deps.api.reserve).toHaveBeenCalledTimes(1);
  expect(deps.sdk.close).not.toHaveBeenCalled();
});

test('a server error is an unknown result too', async () => {
  const deps = makeDeps({ api: { reserve: jest.fn().mockRejectedValue(failure(503, 'SERVICE_UNAVAILABLE', 'busy')) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Reserve' }));
  expect(await screen.findByText(/Check My reservations/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Reserve' })).toBeDisabled();
});

test('a 429 is never retried', async () => {
  const deps = makeDeps({ api: { reserve: jest.fn().mockRejectedValue(failure(429, 'RATE_LIMITED', 'slow down')) } });
  renderReserve(deps);
  const reserve = await screen.findByRole('button', { name: 'Reserve' });
  fireEvent.click(reserve);
  expect(await screen.findByText('Too many attempts. Please try again in a few minutes.')).toBeInTheDocument();
  expect(reserve).toBeDisabled();
  fireEvent.click(reserve);
  await settle();
  expect(deps.api.reserve).toHaveBeenCalledTimes(1);
});

test('an expired ticket at submit shows the expired message', async () => {
  const deps = makeDeps({ api: { reserve: jest.fn().mockRejectedValue(failure(410, 'ORDER_TICKET_EXPIRED', 'x')) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Reserve' }));
  expect(await screen.findByText(EXPIRED)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Reserve' })).toBeNull();
});

test('a changed price shows the message and offers a reload, then reserves at the new price when pressed', async () => {
  const reserve = jest.fn()
    .mockRejectedValueOnce(failure(409, 'CONFLICT', PRICE_CHANGED))
    .mockResolvedValueOnce({ reservation_id: 100, quantity: 2, status: 'pending' });
  const productRead = jest.fn().mockResolvedValueOnce(product).mockResolvedValueOnce({ ...product, price: 85 });
  const deps = makeDeps({ api: { reserve, product: productRead } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Reserve' }));
  expect(await screen.findByText(PRICE_CHANGED)).toBeInTheDocument();
  await settle();
  expect(reserve).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Reload product' }));
  await waitFor(() => expect(productRead).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('฿85')).toBeInTheDocument();
  expect(screen.queryByText(PRICE_CHANGED)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
  await waitFor(() => expect(reserve).toHaveBeenCalledTimes(2));
  expect(reserve.mock.calls[1][0].reserved_unit_price).toBe(85);
});

const ON_REQUEST = "This product's price is on request. Please contact the seller.";
const ON_REQUEST_REFUSAL = "This product's price is on request; contact the seller";
const onRequestProduct = { ...product, price: 0, price_on_request: true };

test('a price-on-request product shows no price and no form', async () => {
  const deps = makeDeps({ api: { product: jest.fn(async () => onRequestProduct) } });
  const { container } = renderReserve(deps);
  expect(await screen.findByText('Price on request')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent(ON_REQUEST);
  expect(container.textContent).not.toContain('฿');
  expect(screen.queryByRole('button', { name: 'Reserve' })).toBeNull();
  expect(screen.queryByLabelText('Quantity')).toBeNull();
  expect(deps.api.reserve).not.toHaveBeenCalled();
});

test('a product that turns price-on-request while the form is open: refusal shown, reload removes the form', async () => {
  const reserve = jest.fn().mockRejectedValue(failure(409, 'CONFLICT', ON_REQUEST_REFUSAL));
  const productRead = jest.fn().mockResolvedValueOnce(product).mockResolvedValueOnce(onRequestProduct);
  const deps = makeDeps({ api: { reserve, product: productRead } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Reserve' }));
  expect(await screen.findByText(ON_REQUEST_REFUSAL)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Reload product' }));
  expect(await screen.findByText('Price on request')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent(ON_REQUEST);
  expect(screen.queryByText(ON_REQUEST_REFUSAL)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Reserve' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Reload product' })).toBeNull();
  expect(reserve).toHaveBeenCalledTimes(1);
});

test('the five-pending refusal shows the server message', async () => {
  const message = 'You have 5 pending reservations. Cancel one or wait for the seller.';
  const deps = makeDeps({ api: { reserve: jest.fn().mockRejectedValue(failure(409, 'CONFLICT', message)) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Reserve' }));
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Reload product' })).toBeNull();
});

const unfinished = () => Object.assign(new Error(UNFINISHED), { code: 'LINE_SIGN_IN_UNFINISHED' });

test(`LINE sign-in that never finishes before the ticket check shows "${UNFINISHED}"`, async () => {
  const deps = makeDeps({ sdk: { idToken: jest.fn().mockRejectedValue(unfinished()) } });
  renderReserve(deps);
  expect(await screen.findByText(UNFINISHED)).toBeInTheDocument();
  expect(deps.api.checkTicket).not.toHaveBeenCalled();
});

test('LINE sign-in that never finishes after the ticket check shows the same message', async () => {
  const deps = makeDeps({ signInWithLine: jest.fn().mockRejectedValue(unfinished()) });
  renderReserve(deps);
  expect(await screen.findByText(UNFINISHED)).toBeInTheDocument();
  expect(deps.api.product).not.toHaveBeenCalled();
});

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

test('editing the form while a reserve is in flight cannot send a second reserve', async () => {
  const first = deferred();
  const reserve = jest.fn()
    .mockImplementationOnce(() => first.promise)
    .mockRejectedValue(failure(410, 'ORDER_TICKET_EXPIRED', 'x'));
  const deps = makeDeps({ api: { reserve } });
  const { container } = renderReserve(deps);
  const button = await screen.findByRole('button', { name: 'Reserve' });
  fireEvent.click(button);
  await waitFor(() => expect(reserve).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '3' } });
  fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '0811111111' } });
  expect(button).toBeDisabled();
  expect(screen.getByLabelText('Quantity')).toBeDisabled();
  fireEvent.click(button);
  fireEvent.submit(container.querySelector('form'));
  await settle();
  expect(reserve).toHaveBeenCalledTimes(1);
  expect(deps.api.saveContact).not.toHaveBeenCalled();
  first.resolve({ reservation_id: 99, quantity: 2, status: 'pending' });
  expect(await screen.findByText('Reserved 2 × Jasmine rice, #99')).toBeInTheDocument();
  await settle();
  expect(screen.queryByText(EXPIRED)).toBeNull();
  expect(reserve).toHaveBeenCalledTimes(1);
});

test('a second submit while saving contact details sends one save and one reserve', async () => {
  const save = deferred();
  const deps = makeDeps({ api: { saveContact: jest.fn(() => save.promise) } });
  const { container } = renderReserve(deps);
  fireEvent.change(await screen.findByLabelText('Phone number'), { target: { value: '0899999999' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reserve' }));
  fireEvent.submit(container.querySelector('form'));
  fireEvent.submit(container.querySelector('form'));
  await settle();
  expect(deps.api.saveContact).toHaveBeenCalledTimes(1);
  save.resolve({});
  expect(await screen.findByText('Reserved 2 × Jasmine rice, #99')).toBeInTheDocument();
  expect(deps.api.reserve).toHaveBeenCalledTimes(1);
});

test('Reload product does not re-enable Reserve while it is loading', async () => {
  const reload = deferred();
  const productRead = jest.fn().mockResolvedValueOnce(product).mockImplementationOnce(() => reload.promise);
  const reserve = jest.fn().mockRejectedValueOnce(failure(409, 'CONFLICT', PRICE_CHANGED))
    .mockResolvedValue({ reservation_id: 100, quantity: 2, status: 'pending' });
  const deps = makeDeps({ api: { product: productRead, reserve } });
  const { container } = renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'Reserve' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Reload product' }));
  fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '1' } });
  const button = screen.getByRole('button', { name: 'Reserve' });
  expect(button).toBeDisabled();
  fireEvent.submit(container.querySelector('form'));
  await settle();
  expect(reserve).toHaveBeenCalledTimes(1);
  reload.resolve({ ...product, price: 85 });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Reserve' })).toBeEnabled());
  expect(reserve).toHaveBeenCalledTimes(1);
});

describe('LINE ID', () => {
  const LABEL = 'Your LINE ID (optional)';
  const statusWith = contactLineId => jest.fn(async () => ({ isLinked: true, maskedAccount: null, contactLineId, undoOffer: null }));
  const enter = async value => fireEvent.change(await screen.findByLabelText(LABEL), { target: { value } });
  const reserve = async () => fireEvent.click(await screen.findByRole('button', { name: 'Reserve' }));

  test('the saved LINE ID is shown and not saved again when unchanged', async () => {
    const deps = makeDeps({ api: { status: statusWith('somchai.j') } });
    renderReserve(deps);
    expect(await screen.findByLabelText(LABEL)).toHaveValue('somchai.j');
    expect(screen.getByText('Sellers you order from will see your LINE name and the contact details you provide.')).toBeInTheDocument();
    await reserve();
    await waitFor(() => expect(deps.api.reserve).toHaveBeenCalledTimes(1));
    expect(deps.api.saveContact).not.toHaveBeenCalled();
  });

  test.each([['New.ID', 'new.id'], ['', '']])('changing it to %j is saved before reserving', async (typed, saved) => {
    const deps = makeDeps({ api: { status: statusWith('somchai.j') } });
    renderReserve(deps);
    await enter(typed);
    await reserve();
    await waitFor(() => expect(deps.api.reserve).toHaveBeenCalledTimes(1));
    expect(deps.api.saveContact.mock.calls).toEqual([[{ phoneNumber: me.phoneNumber, address: me.address, contactLineId: saved }]]);
    expect(deps.api.saveContact.mock.invocationCallOrder[0]).toBeLessThan(deps.api.reserve.mock.invocationCallOrder[0]);
  });

  test('an invalid one is explained and nothing is sent', async () => {
    const deps = makeDeps();
    renderReserve(deps);
    await enter('https://line.me/x');
    await reserve();
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a LINE ID using letters, numbers, dots, dashes or underscores.');
    expect(deps.api.saveContact).not.toHaveBeenCalled();
    expect(deps.api.reserve).not.toHaveBeenCalled();
  });

  test('when the saved one cannot be read, saving another field leaves it alone', async () => {
    const deps = makeDeps({ api: { status: jest.fn(async () => { throw networkFailure(); }) } });
    renderReserve(deps);
    fireEvent.change(await screen.findByLabelText('Phone number'), { target: { value: '0899999999' } });
    await reserve();
    await waitFor(() => expect(deps.api.reserve).toHaveBeenCalledTimes(1));
    expect(deps.api.saveContact.mock.calls).toEqual([[{ phoneNumber: '0899999999', address: me.address }]]);
  });
});
