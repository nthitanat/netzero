import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import SignInGate, { Notice } from '../SignInGate';
import { useLiffDeps } from '../liffDeps';
import LineIdField from '../LineIdField';
import { ADDRESS_MAX, contactProblem, normalizeContact, PHONE_MAX } from '../contactFields';
import {
  codeOf, isRateLimited, isUnknownResult, PRESS_AGAIN, PRICE_CHANGED, PRICE_ON_REQUEST, PRICE_ON_REQUEST_REFUSED,
  SELLERS_SEE, serverMessage, signInMessage,
  SOMETHING_WRONG, statusOf, TICKET_EXPIRED, TICKET_NOT_YOURS, TOO_MANY_ATTEMPTS, UNKNOWN_RESERVATION
} from '../liffMessages';

// #/liff/reserve?ticket= (design 6.10, 7.4). The order ticket is checked before LINE sign-in;
// product and seller text render as text only.
const TICKET_ID = /^[A-Za-z0-9_-]{43}$/;
const CONTACT_FAILED = "We couldn't save your contact details. Please try again.";

function ticketMessage(error) {
  const code = codeOf(error);
  if (code === 'ORDER_TICKET_NOT_YOURS') return TICKET_NOT_YOURS;
  if (code === 'ORDER_TICKET_EXPIRED' || statusOf(error) === 410) return TICKET_EXPIRED;
  return signInMessage(error);
}

// The chat the page was opened from: 'group' or 'room' only; anything else (a 1:1 chat, an
// external browser, an SDK error) is not shared.
function inSharedChat(sdk) {
  try {
    const type = sdk.context?.()?.type;
    return type === 'group' || type === 'room';
  } catch {
    return false;
  }
}

export default function LiffReserve() {
  const { sdk, api } = useLiffDeps();
  const [params] = useSearchParams();
  const ticketId = params.get('ticket') || '';
  const [check, setCheck] = useState({ phase: 'checking' });
  const started = useRef(null);

  useEffect(() => {
    let live = true;
    if (!TICKET_ID.test(ticketId)) {
      setCheck({ phase: 'refused', message: TICKET_EXPIRED });
      return undefined;
    }
    // One check per page, even when React runs the effect twice.
    if (!started.current) started.current = (async () => api.checkTicket(ticketId, await sdk.idToken()))();
    started.current.then(ticket => { if (live) setCheck({ phase: 'ok', ticket }); },
      error => { if (live) setCheck({ phase: 'refused', message: ticketMessage(error) }); });
    return () => { live = false; };
  }, [api, sdk, ticketId]);

  if (check.phase === 'checking') return <Notice testId="liff-loading">Checking your order form…</Notice>;
  if (check.phase === 'refused') return <Notice testId="liff-refused">{check.message}</Notice>;
  return <SignInGate><ReserveForm ticketId={ticketId} ticket={check.ticket} /></SignInGate>;
}

const toInt = value => (/^\d+$/.test(String(value).trim()) ? Number(value) : NaN);
const productStock = product => Math.max(0, Math.min(Number(product.stock_quantity) || 0,
  Number(product.unassigned_stock_quantity ?? product.stock_quantity) || 0));
const clamp = (value, max) => Math.max(1, Math.min(toInt(value) || 1, max));
const formatPrice = price => '฿' + Number(price).toLocaleString();
function today() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

function reserveFailure(error) {
  if (isRateLimited(error)) return { message: TOO_MANY_ATTEMPTS, locked: true };
  if (isUnknownResult(error)) return { message: UNKNOWN_RESERVATION, locked: true, checkList: true };
  const code = codeOf(error);
  if (code === 'ORDER_TICKET_EXPIRED' || statusOf(error) === 410) return { final: TICKET_EXPIRED };
  if (code === 'ORDER_TICKET_NOT_YOURS') return { final: TICKET_NOT_YOURS };
  if (statusOf(error) === 401 || code === 'REAUTHENTICATION_REQUIRED') return { message: PRESS_AGAIN };
  const message = serverMessage(error);
  // Either refusal means the product changed under the form: a reload shows its new state.
  if (message === PRICE_CHANGED || message === PRICE_ON_REQUEST_REFUSED) return { message, reloadable: true };
  return { message: message || SOMETHING_WRONG };
}

function ReserveForm({ ticketId, ticket }) {
  const { sdk, api } = useLiffDeps();
  const [load, setLoad] = useState({ phase: 'loading' });
  const [form, setForm] = useState(null);
  const [result, setResult] = useState({});
  // A ref, not only state, so a second submit or reload is impossible while one is pending,
  // whatever re-renders happen meanwhile.
  const inFlight = useRef(false);
  // Once a reservation has succeeded, nothing may replace the success view.
  const reserved = useRef(false);
  const show = next => { if (!reserved.current) setResult(next); };

  useEffect(() => {
    let live = true;
    Promise.all([api.product(ticket.productId), api.me(),
      api.productEvents(ticket.productId).catch(() => []), api.status().catch(() => null)])
      .then(([product, me, events, status]) => {
        if (!live) return;
        // null: the saved LINE ID could not be read, so it is only written if the person types one.
        const savedLineId = status ? status.contactLineId || '' : null;
        setLoad({ phase: 'ready', product, me: me || {}, savedLineId,
          events: (Array.isArray(events) ? events : []).filter(event => event.event_product_status === 'confirmed') });
        setForm({ quantity: clamp(ticket.quantity, productStock(product)), option: 'delivery', eventId: '',
          pickupDate: '', address: me?.address || '', phone: me?.phoneNumber || '',
          lineId: savedLineId || '' });
      }, error => { if (live) setLoad({ phase: 'error', message: signInMessage(error) }); });
    return () => { live = false; };
  }, [api, ticket]);

  if (load.phase === 'loading') return <Notice testId="liff-loading">Loading the product…</Notice>;
  if (load.phase === 'error') return <Notice testId="liff-error">{load.message}</Notice>;
  if (result.done) {
    return (
      <main className="liff-page" data-testid="liff-reserved">
        <p>{result.done}</p>
        <p><Link to="/liff/reservations">My reservations</Link></p>
      </main>
    );
  }
  if (result.final) return <Notice testId="liff-refused">{result.final}</Notice>;

  const { product, me, events, savedLineId } = load;
  const event = events.find(item => String(item.event_id) === form.eventId) || null;
  const max = form.option === 'event' && event ? Math.max(0, Number(event.stock_quantity) || 0) : productStock(product);
  // Editing clears only a plain message: never a pending, locked or finished state.
  const change = values => {
    setForm(current => ({ ...current, ...values }));
    setResult(current => (current.busy || current.locked || current.done || inFlight.current ? current : {}));
  };

  const reloadProduct = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setResult({ busy: true });
    try {
      const fresh = await api.product(ticket.productId);
      setLoad(current => ({ ...current, product: fresh }));
      setForm(current => ({ ...current, quantity: clamp(current.quantity, productStock(fresh)) }));
      show({});
    } catch (error) {
      show({ message: signInMessage(error), reloadable: true });
    } finally {
      inFlight.current = false;
    }
  };

  const contactOf = values =>
    normalizeContact({ phoneNumber: values.phone, address: values.address, contactLineId: values.lineId });

  const invalid = () => {
    const quantity = toInt(form.quantity);
    if (form.option === 'event' && !event) return 'Choose an event.';
    if (!(quantity >= 1 && quantity <= max)) return `Choose a quantity from 1 to ${max}.`;
    if (form.option === 'pickup' && !form.pickupDate) return 'Choose a pickup date.';
    if (form.option === 'pickup' && form.pickupDate < today()) return 'Choose a pickup date from today on.';
    if (form.option === 'delivery' && !form.address.trim()) return 'Enter a delivery address.';
    return contactProblem(contactOf(form));
  };

  const reserve = async () => {
    if (inFlight.current || reserved.current || result.busy || result.locked) return;
    const problem = invalid();
    if (problem) { setResult({ message: problem }); return; }
    inFlight.current = true;
    try {
      await submit();
    } finally {
      inFlight.current = false;
    }
  };

  const submit = async () => {
    setResult({ busy: true });
    const quantity = toInt(form.quantity);
    const { phoneNumber, address: typedAddress, contactLineId } = contactOf(form);
    const address = form.option === 'delivery' ? typedAddress : (me.address || '');
    const lineIdChanged = contactLineId !== (savedLineId || '');
    if (phoneNumber !== (me.phoneNumber || '') || address !== (me.address || '') || lineIdChanged) {
      try {
        await api.saveContact({ phoneNumber, address, ...(lineIdChanged && { contactLineId }) });
        setLoad(current => ({ ...current, me: { ...current.me, phoneNumber, address },
          ...(lineIdChanged && { savedLineId: contactLineId }) }));
      } catch (error) {
        if (isRateLimited(error)) show({ message: TOO_MANY_ATTEMPTS, locked: true });
        else if (statusOf(error) === 401) show({ message: PRESS_AGAIN });
        else show({ message: serverMessage(error) && !isUnknownResult(error) ? serverMessage(error) : CONTACT_FAILED });
        return;
      }
    }
    let reservation;
    try {
      // Sent once. A failure is shown, never retried by the page.
      reservation = await api.reserve({
        product_id: product.id,
        quantity,
        reserved_unit_price: product.price,
        option_of_delivery: form.option,
        shipping_address: form.option === 'delivery' ? address : null,
        pickup_date: form.option === 'pickup' ? form.pickupDate : null,
        event_id: form.option === 'event' ? event.event_id : null,
        order_ticket_id: ticketId
      });
    } catch (error) {
      show(reserveFailure(error));
      return;
    }
    reserved.current = true;
    const text = `Reserved ${reservation?.quantity ?? quantity} × ${product.title}, #${reservation?.reservation_id}`;
    setResult({ done: text });
    if (sdk.isInClient()) {
      // Only a group or room gets the note: in a 1:1 chat it would start an AI turn (R-25).
      if (inSharedChat(sdk)) {
        try { await sdk.sendMessages([{ type: 'text', text }]); } catch { /* the reservation stands */ }
      }
      sdk.close();
    }
  };

  const stock = productStock(product);
  const onRequest = product.price_on_request === true;
  const reservable = product.type === 'market' && stock > 0 && !onRequest;
  return (
    <main className="liff-page" data-testid="liff-reserve">
      <h1>{product.title}</h1>
      {product.description && <p>{product.description}</p>}
      <p><span>{onRequest ? 'Price on request' : formatPrice(product.price)}</span> · <span>{stock} in stock</span></p>
      {product.type !== 'market' && <p role="alert">Only market products can be reserved from LINE.</p>}
      {product.type === 'market' && onRequest && <p role="alert">{PRICE_ON_REQUEST}</p>}
      {product.type === 'market' && !onRequest && stock === 0 && <p role="alert">This product is out of stock.</p>}
      {reservable && (
        <form onSubmit={event => { event.preventDefault(); reserve(); }}>
          <fieldset disabled={Boolean(result.busy)} className="liff-form-fields">
          <label htmlFor="liff-quantity">Quantity</label>
          <input id="liff-quantity" type="number" min="1" max={max} value={form.quantity}
            onChange={event => change({ quantity: event.target.value })} />

          <fieldset>
            <legend>How to get it</legend>
            {[['delivery', 'Delivery'], ['pickup', 'Pickup'], ['event', 'At an event']].map(([value, label]) => (
              <label key={value}>
                <input type="radio" name="liff-delivery" value={value} checked={form.option === value}
                  onChange={() => change({ option: value })} />
                {label}
              </label>
            ))}
          </fieldset>

          {form.option === 'pickup' && (
            <>
              <label htmlFor="liff-pickup-date">Pickup date</label>
              <input id="liff-pickup-date" type="date" min={today()} value={form.pickupDate}
                onChange={event => change({ pickupDate: event.target.value })} />
            </>
          )}
          {form.option === 'event' && (events.length === 0 ? <p>No events offer this product right now.</p> : (
            <>
              <label htmlFor="liff-event">Event</label>
              <select id="liff-event" value={form.eventId} onChange={event => {
                const chosen = events.find(item => String(item.event_id) === event.target.value);
                change({ eventId: event.target.value,
                  quantity: chosen ? Math.min(toInt(form.quantity) || 1, Math.max(1, Number(chosen.stock_quantity) || 0)) : form.quantity });
              }}>
                <option value="">Choose an event</option>
                {events.map(item => (
                  <option key={item.event_id} value={String(item.event_id)}>
                    {`${item.event_title} (${item.stock_quantity} left)`}
                  </option>
                ))}
              </select>
            </>
          ))}
          {form.option === 'delivery' && (
            <>
              <label htmlFor="liff-address">Delivery address</label>
              <textarea id="liff-address" rows={3} maxLength={ADDRESS_MAX} value={form.address}
                onChange={event => change({ address: event.target.value })} />
            </>
          )}

          <label htmlFor="liff-phone">Phone number</label>
          <input id="liff-phone" type="tel" maxLength={PHONE_MAX} value={form.phone}
            onChange={event => change({ phone: event.target.value })} />

          <LineIdField id="liff-line-id" value={form.lineId} onChange={lineId => change({ lineId })} />
          <p>{SELLERS_SEE}</p>

          </fieldset>
          {result.message && <p role="alert">{result.message}</p>}
          {result.checkList && <p><Link to="/liff/reservations">My reservations</Link></p>}
          {result.reloadable && <button type="button" onClick={reloadProduct} disabled={result.busy}>Reload product</button>}
          <button type="submit" disabled={Boolean(result.busy || result.locked)}>Reserve</button>
        </form>
      )}
    </main>
  );
}
