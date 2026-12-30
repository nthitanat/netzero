import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiffDeps } from '../../liffDeps';
import {
  codeOf, isRateLimited, isUnknownResult, PRESS_AGAIN, serverText, signInMessage, SOMETHING_WRONG, statusOf,
  TOO_MANY_ATTEMPTS, UNKNOWN_CANCEL
} from '../../liffMessages';

function cancelFailure(error) {
  if (isRateLimited(error)) return { message: TOO_MANY_ATTEMPTS };
  if (isUnknownResult(error)) return { message: UNKNOWN_CANCEL, canReload: true };
  if (statusOf(error) === 401 || codeOf(error) === 'REAUTHENTICATION_REQUIRED') return { message: PRESS_AGAIN };
  return { message: serverText(error) || SOMETHING_WRONG };
}

// The person's own reservations, and cancelling a pending one after they confirm.
export default function useLiffReservations() {
  const { api } = useLiffDeps();
  const [list, setList] = useState({ phase: 'loading', rows: [] });
  const [action, setAction] = useState({});
  const inFlight = useRef(false);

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

  const handleAsk = row => setAction({ asking: row });
  const handleKeep = () => { if (!inFlight.current) setAction({}); };
  const handleCancel = async () => {
    if (inFlight.current || !action.asking) return;
    inFlight.current = true;
    const { asking } = action;
    const id = asking.reservation_id;
    setAction({ asking, busy: true });
    try {
      // Sent once; an unclear result asks the person to reload instead of sending it again.
      const updated = await api.cancel(id);
      setList(current => ({ ...current, rows: current.rows.map(row => (row.reservation_id === id
        ? { ...row, ...(updated || {}), status: updated?.status || 'cancelled' } : row)) }));
      setAction({ isCancelled: true });
    } catch (error) {
      setAction(cancelFailure(error));
    } finally {
      inFlight.current = false;
    }
  };
  const handleReload = () => { setAction({}); load(() => true); };

  return { list, action, handleAsk, handleKeep, handleCancel, handleReload };
}
