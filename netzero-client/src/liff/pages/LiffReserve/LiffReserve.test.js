import '@testing-library/jest-dom';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import LiffReserve from './LiffReserve';
import { failure, makeDeps, me, networkFailure, product, renderPage, TICKET } from '../testDeps';

const NOT_YOURS = 'แบบจองนี้เป็นของคนอื่น';
const EXPIRED = 'แบบจองนี้หมดอายุแล้ว';
const PRICE_CHANGED = 'The product price changed. Reload the product before reserving.';
const PRICE_CHANGED_TEXT = 'ราคาสินค้าเปลี่ยนแล้ว กรุณาโหลดข้อมูลสินค้าใหม่ก่อนจอง';
const RESERVED = 'Jasmine rice × 2';
const UNFINISHED = 'เข้าสู่ระบบด้วย LINE ไม่สำเร็จ กรุณาปิดหน้านี้แล้วเปิดใหม่จาก LINE';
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
  expect(screen.queryByRole('button', { name: 'จองสินค้า' })).toBeNull();
  expect(container).not.toHaveTextContent('Jasmine rice');
  fireEvent.click(screen.getByRole('button', { name: 'กลับไปที่ LINE' }));
  expect(deps.sdk.close).toHaveBeenCalledTimes(1);
});

test(`expired ticket shows "${EXPIRED}"`, async () => {
  const deps = makeDeps({ api: { checkTicket: jest.fn().mockRejectedValue(failure(410, 'ORDER_TICKET_EXPIRED', 'x')) } });
  renderReserve(deps);
  expect(await screen.findByText(EXPIRED)).toBeInTheDocument();
  await settle();
  expect(deps.signInWithLine).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'จองสินค้า' })).toBeNull();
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
  expect(await screen.findByRole('button', { name: 'จองสินค้า' })).toBeInTheDocument();
  expect(deps.order.slice(0, 3)).toEqual(['check', 'sign-in', 'product']);
});

test('product text renders as text', async () => {
  const title = '<script>window.hacked = true</script><b>Rice</b>';
  const community = { name_th: '<img src=x onerror="window.hacked = true">' };
  const deps = makeDeps({ api: { product: jest.fn(async () => ({ ...product, title, community })) } });
  const { container } = renderReserve(deps);
  expect(await screen.findByText(title)).toBeInTheDocument();
  expect(screen.getByText(community.name_th)).toBeInTheDocument();
  expect(container.querySelector('script')).toBeNull();
  expect(container.querySelector('b')).toBeNull();
  expect(container.querySelector('img[onerror]')).toBeNull();
  expect(window.hacked).toBeUndefined();
});

test('reserving from a group sends the ticket, the listed price and the address, and posts a note', async () => {
  const deps = makeDeps({ sdk: { context: jest.fn(() => ({ type: 'group' })) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
  await waitFor(() => expect(deps.sdk.sendMessages).toHaveBeenCalledTimes(1));
  expect(deps.api.reserve).toHaveBeenCalledWith({
    product_id: 12, quantity: 2, reserved_unit_price: 80, option_of_delivery: 'delivery',
    shipping_address: me.address, pickup_date: null, event_id: null, order_ticket_id: TICKET
  });
  expect(deps.sdk.sendMessages).toHaveBeenCalledWith([{ type: 'text', text: 'จองแล้ว Jasmine rice × 2 (#99)' }]);
  expect(deps.api.saveContact).not.toHaveBeenCalled();
});

test('the result stays on screen until the person goes back to LINE', async () => {
  const deps = makeDeps();
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
  const done = await screen.findByTestId('liff-reserved');
  for (const text of ['จองแล้ว', '#99', RESERVED, 'จัดส่ง', '฿160']) expect(done).toHaveTextContent(text);
  await settle();
  expect(deps.sdk.close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'กลับไปที่ LINE' }));
  expect(deps.sdk.close).toHaveBeenCalledTimes(1);
});

// A note in a 1:1 chat would start an AI turn (ruling R-25), so it is posted only in a group or a
// room (the server ignores rooms, R-20, so a note there is harmless).
test('reserving from a room posts the note', async () => {
  const deps = makeDeps({ sdk: { context: jest.fn(() => ({ type: 'room' })) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
  await waitFor(() => expect(deps.sdk.sendMessages).toHaveBeenCalledTimes(1));
});

for (const context of [{ type: 'utou' }, { type: 'none' }, { type: 'external' }, null, undefined]) {
  test(`reserving from context ${JSON.stringify(context)} posts no note`, async () => {
    const deps = makeDeps({ sdk: { context: jest.fn(() => context) } });
    renderReserve(deps);
    fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
    expect(await screen.findByText(RESERVED)).toBeInTheDocument();
    await settle();
    expect(deps.api.reserve).toHaveBeenCalledTimes(1);
    expect(deps.sdk.sendMessages).not.toHaveBeenCalled();
  });
}

test('a context lookup that throws posts no note', async () => {
  const deps = makeDeps({ sdk: { context: jest.fn(() => { throw new Error('not ready'); }) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
  expect(await screen.findByText(RESERVED)).toBeInTheDocument();
  await settle();
  expect(deps.sdk.sendMessages).not.toHaveBeenCalled();
});

test('outside LINE the result has no way back to a chat and no note is posted', async () => {
  const deps = makeDeps({ sdk: { isInClient: jest.fn(() => false), context: jest.fn(() => ({ type: 'group' })) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
  expect(await screen.findByText(RESERVED)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'กลับไปที่ LINE' })).toBeNull();
  expect(screen.getByRole('link', { name: 'ดูการจองของฉัน' })).toBeInTheDocument();
  expect(deps.sdk.sendMessages).not.toHaveBeenCalled();
});

test('the plus and minus buttons stay between 1 and the stock, and the total follows', async () => {
  renderReserve(makeDeps());
  const quantity = await screen.findByLabelText('จำนวน');
  const more = screen.getByRole('button', { name: 'เพิ่มจำนวน' });
  const less = screen.getByRole('button', { name: 'ลดจำนวน' });
  expect(screen.getByText('฿160')).toBeInTheDocument();
  fireEvent.click(more);
  fireEvent.click(more);
  expect(quantity).toHaveValue(4);
  expect(more).toBeDisabled();
  expect(screen.getByText('฿320')).toBeInTheDocument();
  for (let i = 0; i < 3; i += 1) fireEvent.click(less);
  expect(quantity).toHaveValue(1);
  expect(less).toBeDisabled();
});

test('a product photo that is missing or fails to load leaves a plain tile', async () => {
  const deps = makeDeps({ api: { product: jest.fn(async () => ({ ...product, thumbnail_url: 'https://api.example.test/p.jpg' })) } });
  renderReserve(deps);
  await screen.findByRole('heading', { name: 'Jasmine rice' });
  const photo = screen.getByAltText('');
  expect(photo).toHaveAttribute('src', 'https://api.example.test/p.jpg');
  fireEvent.error(photo);
  expect(screen.queryByAltText('')).toBeNull();
});

const edit = async () => fireEvent.click(await screen.findByRole('button', { name: 'แก้ไข' }));
const typeIn = (label, value) => fireEvent.change(screen.getByLabelText(label + ' (ไม่บังคับ)'), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));

test('Reserve shows the saved details and asks for none of them', async () => {
  renderReserve(makeDeps());
  expect(await screen.findByText(me.address)).toBeInTheDocument();
  expect(screen.getByText(me.phoneNumber)).toBeInTheDocument();
  expect(screen.queryByLabelText(/ที่อยู่|เบอร์|LINE ID/)).toBeNull();
  expect(screen.getByText('ผู้ขายจะเห็นชื่อ LINE และข้อมูลติดต่อที่คุณให้ไว้')).toBeInTheDocument();
});

test('edited details are saved, keep the order form as it was, and are used for the reservation', async () => {
  const deps = makeDeps();
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'เพิ่มจำนวน' }));
  await edit();
  typeIn('เบอร์โทรศัพท์', '0899999999');
  typeIn('ที่อยู่จัดส่ง', '9 New Road, Chiang Mai 50000');
  save();
  expect(await screen.findByRole('button', { name: 'จองสินค้า' })).toBeInTheDocument();
  expect(screen.getByText('9 New Road, Chiang Mai 50000')).toBeInTheDocument();
  expect(deps.api.saveContact.mock.calls).toEqual([[{ phoneNumber: '0899999999', address: '9 New Road, Chiang Mai 50000' }]]);
  expect(screen.getByLabelText('จำนวน')).toHaveValue(3);
  fireEvent.click(screen.getByRole('button', { name: 'จองสินค้า' }));
  await waitFor(() => expect(deps.api.reserve).toHaveBeenCalledTimes(1));
  expect(deps.api.reserve.mock.calls[0][0]).toMatchObject({ quantity: 3, shipping_address: '9 New Road, Chiang Mai 50000' });
  expect(deps.api.saveContact).toHaveBeenCalledTimes(1);
});

test('a failed save keeps what was typed and explains it in Thai; going back changes nothing', async () => {
  const deps = makeDeps({ api: { saveContact: jest.fn().mockRejectedValue(failure(400, 'VALIDATION', 'Some new English refusal')) } });
  renderReserve(deps);
  await edit();
  typeIn('เบอร์โทรศัพท์', '0899999999');
  save();
  expect(await screen.findByRole('alert')).toHaveTextContent('บันทึกข้อมูลไม่สำเร็จ กรุณาลองใหม่');
  expect(screen.getByLabelText('เบอร์โทรศัพท์ (ไม่บังคับ)')).toHaveValue('0899999999');
  fireEvent.click(screen.getByRole('button', { name: 'กลับ' }));
  expect(await screen.findByText(me.phoneNumber)).toBeInTheDocument();
});

test('delivery needs a saved address; picking it up does not', async () => {
  const deps = makeDeps({ api: { me: jest.fn(async () => ({ id: 7, phoneNumber: null, address: null })) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('กรุณาเพิ่มที่อยู่สำหรับจัดส่ง');
  expect(deps.api.reserve).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('รับที่ร้าน'));
  fireEvent.change(screen.getByLabelText('วันที่มารับ'), { target: { value: '2099-01-02' } });
  fireEvent.click(screen.getByRole('button', { name: 'จองสินค้า' }));
  await waitFor(() => expect(deps.api.reserve).toHaveBeenCalledTimes(1));
});

test('the quantity is bounded by stock', async () => {
  const deps = makeDeps({ api: { checkTicket: jest.fn(async () => ({ productId: 12, quantity: 9, expiresAt: 'x' })) } });
  renderReserve(deps);
  const quantity = await screen.findByLabelText('จำนวน');
  expect(quantity).toHaveValue(4);
  expect(quantity).toHaveAttribute('max', '4');
  fireEvent.change(quantity, { target: { value: '7' } });
  fireEvent.click(screen.getByRole('button', { name: 'จองสินค้า' }));
  expect(await screen.findByText('กรุณาเลือกจำนวน 1 ถึง 4')).toBeInTheDocument();
  expect(deps.api.reserve).not.toHaveBeenCalled();
});

test('an event pickup uses the event stock and still sends the listed price', async () => {
  const events = [{ event_id: 3, event_title: 'Green fair', stock_quantity: 1, event_price: 70, event_product_status: 'confirmed' },
    { event_id: 4, event_title: 'Draft fair', stock_quantity: 9, event_price: 70, event_product_status: 'pending' }];
  const deps = makeDeps({ api: { productEvents: jest.fn(async () => events) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByLabelText('รับที่กิจกรรม'));
  expect(screen.queryByRole('option', { name: /Draft fair/ })).toBeNull();
  fireEvent.change(screen.getByLabelText('กิจกรรม'), { target: { value: '3' } });
  expect(screen.getByLabelText('จำนวน')).toHaveValue(1);
  fireEvent.click(screen.getByRole('button', { name: 'จองสินค้า' }));
  await waitFor(() => expect(deps.api.reserve).toHaveBeenCalledTimes(1));
  expect(deps.api.reserve.mock.calls[0][0]).toMatchObject({ option_of_delivery: 'event', event_id: 3, quantity: 1,
    reserved_unit_price: 80, shipping_address: null, pickup_date: null });
});

test('pickup needs a date', async () => {
  const deps = makeDeps();
  renderReserve(deps);
  fireEvent.click(await screen.findByLabelText('รับที่ร้าน'));
  fireEvent.click(screen.getByRole('button', { name: 'จองสินค้า' }));
  expect(await screen.findByText('กรุณาเลือกวันที่มารับ')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('วันที่มารับ'), { target: { value: '2099-01-02' } });
  fireEvent.click(screen.getByRole('button', { name: 'จองสินค้า' }));
  await waitFor(() => expect(deps.api.reserve).toHaveBeenCalledTimes(1));
  expect(deps.api.reserve.mock.calls[0][0]).toMatchObject({ option_of_delivery: 'pickup', pickup_date: '2099-01-02',
    shipping_address: null, event_id: null });
});

test('a failed reserve is not retried', async () => {
  const deps = makeDeps({ api: { reserve: jest.fn().mockRejectedValue(networkFailure()) } });
  renderReserve(deps);
  const reserve = await screen.findByRole('button', { name: 'จองสินค้า' });
  fireEvent.click(reserve);
  expect(await screen.findByText(/กรุณาดูที่การจองของฉันก่อนลองใหม่/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'ดูการจองของฉัน' })).toBeInTheDocument();
  expect(reserve).toBeDisabled();
  fireEvent.click(reserve);
  await settle();
  expect(deps.api.reserve).toHaveBeenCalledTimes(1);
  expect(deps.sdk.close).not.toHaveBeenCalled();
});

test('a server error is an unknown result too', async () => {
  const deps = makeDeps({ api: { reserve: jest.fn().mockRejectedValue(failure(503, 'SERVICE_UNAVAILABLE', 'busy')) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
  expect(await screen.findByText(/กรุณาดูที่การจองของฉันก่อนลองใหม่/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'จองสินค้า' })).toBeDisabled();
});

test('a 429 is never retried', async () => {
  const deps = makeDeps({ api: { reserve: jest.fn().mockRejectedValue(failure(429, 'RATE_LIMITED', 'slow down')) } });
  renderReserve(deps);
  const reserve = await screen.findByRole('button', { name: 'จองสินค้า' });
  fireEvent.click(reserve);
  expect(await screen.findByText('ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่')).toBeInTheDocument();
  expect(reserve).toBeDisabled();
  fireEvent.click(reserve);
  await settle();
  expect(deps.api.reserve).toHaveBeenCalledTimes(1);
});

test('an expired ticket at submit shows the expired message', async () => {
  const deps = makeDeps({ api: { reserve: jest.fn().mockRejectedValue(failure(410, 'ORDER_TICKET_EXPIRED', 'x')) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
  expect(await screen.findByText(EXPIRED)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'จองสินค้า' })).toBeNull();
});

test('a changed price shows the message and offers a reload, then reserves at the new price when pressed', async () => {
  const reserve = jest.fn()
    .mockRejectedValueOnce(failure(409, 'CONFLICT', PRICE_CHANGED))
    .mockResolvedValueOnce({ reservation_id: 100, quantity: 2, status: 'pending' });
  const productRead = jest.fn().mockResolvedValueOnce(product).mockResolvedValueOnce({ ...product, price: 85 });
  const deps = makeDeps({ api: { reserve, product: productRead } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
  expect(await screen.findByText(PRICE_CHANGED_TEXT)).toBeInTheDocument();
  await settle();
  expect(reserve).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'โหลดข้อมูลสินค้าใหม่' }));
  await waitFor(() => expect(productRead).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('฿85')).toBeInTheDocument();
  expect(screen.queryByText(PRICE_CHANGED_TEXT)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'จองสินค้า' }));
  await waitFor(() => expect(reserve).toHaveBeenCalledTimes(2));
  expect(reserve.mock.calls[1][0].reserved_unit_price).toBe(85);
});

const ON_REQUEST = 'สินค้านี้ต้องสอบถามราคา กรุณาติดต่อผู้ขาย';
const ON_REQUEST_REFUSAL = "This product's price is on request; contact the seller";
const onRequestProduct = { ...product, price: 0, price_on_request: true };

test('a price-on-request product shows no price and no form', async () => {
  const deps = makeDeps({ api: { product: jest.fn(async () => onRequestProduct) } });
  const { container } = renderReserve(deps);
  expect(await screen.findByText('สอบถามราคา')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent(ON_REQUEST);
  expect(container.textContent).not.toContain('฿');
  expect(screen.queryByRole('button', { name: 'จองสินค้า' })).toBeNull();
  expect(screen.queryByLabelText('จำนวน')).toBeNull();
  expect(deps.api.reserve).not.toHaveBeenCalled();
});

test('a product that turns price-on-request while the form is open: refusal shown, reload removes the form', async () => {
  const reserve = jest.fn().mockRejectedValue(failure(409, 'CONFLICT', ON_REQUEST_REFUSAL));
  const productRead = jest.fn().mockResolvedValueOnce(product).mockResolvedValueOnce(onRequestProduct);
  const deps = makeDeps({ api: { reserve, product: productRead } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
  expect(await screen.findByText(ON_REQUEST)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'โหลดข้อมูลสินค้าใหม่' }));
  expect(await screen.findByText('สอบถามราคา')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent(ON_REQUEST);
  expect(screen.queryByRole('button', { name: 'จองสินค้า' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'โหลดข้อมูลสินค้าใหม่' })).toBeNull();
  expect(reserve).toHaveBeenCalledTimes(1);
});

test('the five-pending refusal is shown in Thai', async () => {
  const message = 'You have 5 pending reservations. Cancel one or wait for the seller.';
  const deps = makeDeps({ api: { reserve: jest.fn().mockRejectedValue(failure(409, 'CONFLICT', message)) } });
  renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
  expect(await screen.findByText('คุณมีการจองที่รอยืนยันครบ 5 รายการแล้ว กรุณายกเลิกบางรายการหรือรอผู้ขายยืนยัน')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'โหลดข้อมูลสินค้าใหม่' })).toBeNull();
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
  const button = await screen.findByRole('button', { name: 'จองสินค้า' });
  fireEvent.click(button);
  await waitFor(() => expect(reserve).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText('จำนวน'), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'แก้ไข' }));
  expect(button).toBeDisabled();
  expect(screen.getByLabelText('จำนวน')).toBeDisabled();
  fireEvent.click(button);
  fireEvent.submit(container.querySelector('form'));
  await settle();
  expect(reserve).toHaveBeenCalledTimes(1);
  expect(deps.api.saveContact).not.toHaveBeenCalled();
  first.resolve({ reservation_id: 99, quantity: 2, status: 'pending' });
  expect(await screen.findByText(RESERVED)).toBeInTheDocument();
  await settle();
  expect(screen.queryByText(EXPIRED)).toBeNull();
  expect(reserve).toHaveBeenCalledTimes(1);
});

test('a double press on save sends one save', async () => {
  const saving = deferred();
  const deps = makeDeps({ api: { saveContact: jest.fn(() => saving.promise) } });
  renderReserve(deps);
  await edit();
  typeIn('เบอร์โทรศัพท์', '0899999999');
  save();
  save();
  await settle();
  expect(deps.api.saveContact).toHaveBeenCalledTimes(1);
  saving.resolve({});
  expect(await screen.findByText('0899999999')).toBeInTheDocument();
});

test('Reload product does not re-enable Reserve while it is loading', async () => {
  const reload = deferred();
  const productRead = jest.fn().mockResolvedValueOnce(product).mockImplementationOnce(() => reload.promise);
  const reserve = jest.fn().mockRejectedValueOnce(failure(409, 'CONFLICT', PRICE_CHANGED))
    .mockResolvedValue({ reservation_id: 100, quantity: 2, status: 'pending' });
  const deps = makeDeps({ api: { product: productRead, reserve } });
  const { container } = renderReserve(deps);
  fireEvent.click(await screen.findByRole('button', { name: 'จองสินค้า' }));
  fireEvent.click(await screen.findByRole('button', { name: 'โหลดข้อมูลสินค้าใหม่' }));
  fireEvent.change(screen.getByLabelText('จำนวน'), { target: { value: '1' } });
  const button = screen.getByRole('button', { name: 'จองสินค้า' });
  expect(button).toBeDisabled();
  fireEvent.submit(container.querySelector('form'));
  await settle();
  expect(reserve).toHaveBeenCalledTimes(1);
  reload.resolve({ ...product, price: 85 });
  await waitFor(() => expect(screen.getByRole('button', { name: 'จองสินค้า' })).toBeEnabled());
  expect(reserve).toHaveBeenCalledTimes(1);
});

describe('LINE ID', () => {
  const statusWith = contactLineId => jest.fn(async () => ({ isLinked: true, maskedAccount: null, contactLineId, undoOffer: null }));

  test('the saved LINE ID is shown and not saved again when unchanged', async () => {
    const deps = makeDeps({ api: { status: statusWith('somchai.j') } });
    renderReserve(deps);
    expect(await screen.findByText('somchai.j')).toBeInTheDocument();
    await edit();
    expect(screen.getByLabelText('LINE ID (ไม่บังคับ)')).toHaveValue('somchai.j');
    save();
    expect(await screen.findByRole('button', { name: 'จองสินค้า' })).toBeInTheDocument();
    expect(deps.api.saveContact).not.toHaveBeenCalled();
  });

  test.each([['New.ID', 'new.id'], ['', '']])('changing it to %j is saved', async (typed, saved) => {
    const deps = makeDeps({ api: { status: statusWith('somchai.j') } });
    renderReserve(deps);
    await edit();
    typeIn('LINE ID', typed);
    save();
    expect(await screen.findByRole('button', { name: 'จองสินค้า' })).toBeInTheDocument();
    expect(deps.api.saveContact.mock.calls).toEqual([[{ phoneNumber: me.phoneNumber, address: me.address, contactLineId: saved }]]);
  });

  test('an invalid one is explained and nothing is sent', async () => {
    const deps = makeDeps();
    renderReserve(deps);
    await edit();
    typeIn('LINE ID', 'https://line.me/x');
    save();
    expect(await screen.findByRole('alert')).toHaveTextContent('LINE ID ใช้ได้เฉพาะตัวอักษรอังกฤษ');
    expect(deps.api.saveContact).not.toHaveBeenCalled();
  });

  test('when the saved one cannot be read, it is not shown as empty and saving another field leaves it alone', async () => {
    const deps = makeDeps({ api: { status: jest.fn(async () => { throw networkFailure(); }) } });
    renderReserve(deps);
    await edit();
    typeIn('เบอร์โทรศัพท์', '0899999999');
    save();
    expect(await screen.findByText('0899999999')).toBeInTheDocument();
    expect(screen.queryByText('LINE ID')).toBeNull();
    expect(deps.api.saveContact.mock.calls).toEqual([[{ phoneNumber: '0899999999', address: me.address }]]);
  });
});
