import { useEffect, useRef, useState } from 'react';
import { useLiffDeps } from '../../liffDeps';

// What a connect would move: the orders of this LINE's automatic account, if it has one.
export default function useWhatMoves() {
  const { api, signInWithLine } = useLiffDeps();
  const [moves, setMoves] = useState({ phase: 'loading', orders: [] });
  const started = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const stop = () => { mounted.current = false; };
    if (started.current) return stop;
    started.current = true;
    (async () => {
      try {
        const signIn = await signInWithLine();
        if (signIn.status !== 'signed-in') {
          return { phase: 'ready', orders: [], needsAccount: signIn.status === 'needs-account' };
        }
        const status = await api.status();
        if (status?.maskedAccount) return { phase: 'connected', orders: [], connectedTo: status.maskedAccount };
        const orders = await api.myReservations();
        return { phase: 'ready', orders: Array.isArray(orders) ? orders : [] };
      } catch {
        return { phase: 'unknown', orders: [] };
      }
    })().then(result => { if (mounted.current) setMoves(result); });
    return stop;
  }, [api, signInWithLine]);
  return moves;
}
