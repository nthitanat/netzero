import { useEffect, useRef, useState } from 'react';
import { useLiffDeps } from '../../liffDeps';
import { TICKET_EXPIRED } from '../../liffMessages';
import { ticketMessage } from './reserveRules';

const TICKET_ID = /^[A-Za-z0-9_-]{43}$/;

// Checks the order ticket, before any LINE sign-in to NetZero (design 6.10).
export default function useOrderTicket(ticketId) {
  const { sdk, api } = useLiffDeps();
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
  return check;
}
