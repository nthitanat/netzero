import { useCallback, useEffect, useState } from 'react';
import SignInGate, { Notice } from '../SignInGate';
import { useLiffDeps } from '../liffDeps';
import {
  codeOf, isRateLimited, isUnknownResult, PRESS_AGAIN, serverMessage, signInMessage, SOMETHING_WRONG,
  statusOf, TOO_MANY_ATTEMPTS, UNKNOWN_CANCEL
} from '../liffMessages';

// #/liff/reservations: the person's own reservations, with Cancel on pending ones (7.4).
const STATUS_TEXT = { pending: 'Pending', confirmed: 'Confirmed', cancelled: 'Cancelled' };

export default function LiffReservations() {
  return <SignInGate offerConnect><ReservationList /></SignInGate>;
}

function deliveryText(row) {
  if (row.option_of_delivery === 'event') return row.event?.title ? `At ${row.event.title}` : 'At an event';
  return row.option_of_delivery === 'pickup' ? 'Pickup' : 'Delivery';
}

function cancelFailure(error) {
  if (isRateLimited(error)) return { message: TOO_MANY_ATTEMPTS };
  if (isUnknownResult(error)) return { message: UNKNOWN_CANCEL, reload: true };
  if (statusOf(error) === 401 || codeOf(error) === 'REAUTHENTICATION_REQUIRED') return { message: PRESS_AGAIN };
  return { message: serverMessage(error) || SOMETHING_WRONG };
}

function ReservationList() {
  const { api } = useLiffDeps();
  const [list, setList] = useState({ phase: 'loading', rows: [] });
  const [action, setAction] = useState({});

  const load = useCallback(isLive => {
    setList(current => ({ ...current, phase: 'loading' }));
    api.myReservations().then(rows => { if (isLive()) setList({ phase: 'ready', rows: Array.isArray(rows) ? rows : [] }); },
      error => { if (isLive()) setList({ phase: 'error', message: signInMessage(error), rows: [] }); });
  }, [api]);

  useEffect(() => {
    let live = true;
    load(() => live);
    return () => { live = false; };
  }, [load]);

  const cancel = async id => {
    if (action.busy) return;
    setAction({ busy: id });
    try {
      // Sent once; an unclear result asks the person to reload instead of sending it again.
      const updated = await api.cancel(id);
      setList(current => ({ ...current, rows: current.rows.map(row => (row.reservation_id === id
        ? { ...row, ...(updated || {}), status: updated?.status || 'cancelled' } : row)) }));
      setAction({});
    } catch (error) {
      setAction(cancelFailure(error));
    }
  };
  const reload = () => { setAction({}); load(() => true); };

  if (list.phase === 'loading') return <Notice testId="liff-loading">Loading your reservations…</Notice>;
  if (list.phase === 'error') return <Notice testId="liff-error">{list.message}</Notice>;
  return (
    <main className="liff-page" data-testid="liff-reservations">
      <h1>My reservations</h1>
      {action.message && <p role="alert">{action.message}</p>}
      {action.reload && <button type="button" onClick={reload}>Reload</button>}
      {list.rows.length === 0 ? <p>You have no reservations yet.</p> : (
        <ul>
          {list.rows.map(row => (
            <li key={row.reservation_id} data-testid={`reservation-${row.reservation_id}`}>
              <p><span>#{row.reservation_id}</span> <strong>{row.product?.title}</strong></p>
              <p><span>{`${row.quantity} ×`}</span> <span>{deliveryText(row)}</span></p>
              <p>{STATUS_TEXT[row.status] || row.status}</p>
              {row.status === 'pending' && (
                <button type="button" onClick={() => cancel(row.reservation_id)} disabled={Boolean(action.busy)}>Cancel</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
