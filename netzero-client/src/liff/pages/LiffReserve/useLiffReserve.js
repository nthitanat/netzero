import { useEffect, useRef, useState } from 'react';
import { useLiffDeps } from '../../liffDeps';
import { contactMessage, signInMessage } from '../../liffMessages';
import { clampQuantity, eventStock, formProblem, inSharedChat, productStock, reserveFailure, toInt } from './reserveRules';

const isConfirmed = event => event.event_product_status === 'confirmed';

// The product, the order form and the buyer's saved details behind the Reserve page.
export default function useLiffReserve({ ticketId, ticket }) {
  const { sdk, api } = useLiffDeps();
  const [load, setLoad] = useState({ phase: 'loading' });
  const [form, setForm] = useState(null);
  const [result, setResult] = useState({});
  const [details, setDetails] = useState({ isOpen: false });
  // A ref, not only state, so a second submit, save or reload is impossible while one is pending,
  // whatever re-renders happen meanwhile.
  const inFlight = useRef(false);
  // Once a reservation has succeeded, nothing may send another or replace the result.
  const reserved = useRef(false);

  useEffect(() => {
    let live = true;
    Promise.all([api.product(ticket.productId), api.me(),
      api.productEvents(ticket.productId).catch(() => []), api.status().catch(() => null)])
      .then(([product, me, events, status]) => {
        if (!live) return;
        setLoad({ phase: 'ready', product, events: (Array.isArray(events) ? events : []).filter(isConfirmed),
          contact: { phoneNumber: me?.phoneNumber || '', address: me?.address || '',
            // null: the saved LINE ID could not be read, so it is only written if the person types one.
            contactLineId: status ? status.contactLineId || '' : null } });
        setForm({ quantity: clampQuantity(ticket.quantity, productStock(product)), option: 'delivery', eventId: '', pickupDate: '' });
      }, error => { if (live) setLoad({ phase: 'error', message: signInMessage(error) }); });
    return () => { live = false; };
  }, [api, ticket]);

  if (load.phase !== 'ready') return { load };

  const { product, events, contact } = load;
  const event = events.find(item => String(item.event_id) === form.eventId) || null;
  const max = form.option === 'event' && event ? eventStock(event) : productStock(product);
  const quantity = toInt(form.quantity);

  // One pending action at a time for the whole page.
  const once = work => async (...args) => {
    if (inFlight.current || reserved.current) return;
    inFlight.current = true;
    try { await work(...args); } finally { inFlight.current = false; }
  };
  // Editing clears only a plain message: never a pending, locked or finished state.
  const change = values => {
    setForm(current => ({ ...current, ...values }));
    setResult(current => (current.busy || current.locked || current.done || inFlight.current ? current : {}));
  };

  const handleOption = option => change({ option });
  const handlePickupDate = pickupDate => change({ pickupDate });
  const handleQuantity = value => change({ quantity: value });
  const handleStep = by => change({ quantity: clampQuantity((quantity || 0) + by, Math.max(1, max)) });
  const handleEvent = eventId => {
    const chosen = events.find(item => String(item.event_id) === eventId);
    change({ eventId, quantity: chosen ? clampQuantity(form.quantity, Math.max(1, eventStock(chosen))) : form.quantity });
  };

  const handleReload = once(async () => {
    setResult({ busy: true });
    try {
      const fresh = await api.product(ticket.productId);
      setLoad(current => ({ ...current, product: fresh }));
      setForm(current => ({ ...current, quantity: clampQuantity(current.quantity, productStock(fresh)) }));
      setResult({});
    } catch (error) {
      setResult({ message: signInMessage(error), reloadable: true });
    }
  });

  const handleOpenDetails = () => { if (!inFlight.current) setDetails({ isOpen: true }); };
  const handleCloseDetails = () => { if (!inFlight.current) setDetails({ isOpen: false }); };
  const handleSaveDetails = once(async values => {
    const isLineIdChanged = values.contactLineId !== (contact.contactLineId || '');
    if (isLineIdChanged || values.phoneNumber !== contact.phoneNumber || values.address !== contact.address) {
      setDetails({ isOpen: true, busy: true });
      const { contactLineId, ...rest } = values;
      try {
        await api.saveContact({ ...rest, ...(isLineIdChanged && { contactLineId }) });
      } catch (error) {
        setDetails({ isOpen: true, message: contactMessage(error) });
        return;
      }
      setLoad(current => ({ ...current,
        contact: { ...rest, contactLineId: isLineIdChanged ? contactLineId : current.contact.contactLineId } }));
      setResult(current => (current.locked ? current : {}));
    }
    setDetails({ isOpen: false });
  });

  const handleReserve = once(async () => {
    if (result.locked) return;
    const problem = formProblem({ form, event, max, address: contact.address });
    if (problem) { setResult({ message: problem }); return; }
    setResult({ busy: true });
    let reservation;
    try {
      // Sent once. A failure is shown, never retried by the page.
      reservation = await api.reserve({
        product_id: product.id,
        quantity,
        reserved_unit_price: product.price,
        option_of_delivery: form.option,
        shipping_address: form.option === 'delivery' ? contact.address : null,
        pickup_date: form.option === 'pickup' ? form.pickupDate : null,
        event_id: form.option === 'event' ? event.event_id : null,
        order_ticket_id: ticketId
      });
    } catch (error) {
      setResult(reserveFailure(error));
      return;
    }
    reserved.current = true;
    const done = { id: reservation?.reservation_id, quantity: reservation?.quantity ?? quantity };
    setResult({ done });
    // Only a group or room gets the note: in a 1:1 chat it would start an AI turn (R-25).
    if (sdk.isInClient() && inSharedChat(sdk)) {
      try {
        await sdk.sendMessages([{ type: 'text', text: `จองแล้ว ${product.title} × ${done.quantity} (#${done.id})` }]);
      } catch { /* the reservation stands */ }
    }
  });

  return {
    load, form, result, details, event, max, quantity,
    handleOption, handlePickupDate, handleQuantity, handleStep, handleEvent,
    handleReload, handleOpenDetails, handleCloseDetails, handleSaveDetails, handleReserve
  };
}
