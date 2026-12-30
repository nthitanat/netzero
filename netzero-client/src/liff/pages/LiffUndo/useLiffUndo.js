import { useEffect, useRef, useState } from 'react';
import { useLiffDeps } from '../../liffDeps';
import { undoMessage } from '../../liffMessages';

// Undo needs only a fresh LINE ID token, so it works whatever the page's session is.
export default function useLiffUndo(undoId) {
  const { sdk, api, connect, signInWithLine, forgetLineSession } = useLiffDeps();
  const [info, setInfo] = useState({ phase: 'loading', status: null });
  const [state, setState] = useState({ phase: 'ready' });
  const started = useRef(false);
  const busy = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Only to show which account this LINE is connected to; a failure still allows Undo.
    (async () => {
      const signIn = await signInWithLine();
      return signIn.status === 'signed-in' ? api.status() : null;
    })().then(status => setInfo({ phase: 'ready', status: status || null }),
      () => setInfo({ phase: 'ready', status: null }));
  }, [api, signInWithLine]);

  const handleUndo = async () => {
    if (busy.current) return;
    busy.current = true;
    setState({ phase: 'busy' });
    try {
      await connect.undo(await sdk.freshIdToken(), undoId);
    } catch (error) {
      // Sent once and never retried.
      setState({ phase: 'failed', message: undoMessage(error) });
      return;
    }
    // The server ended this page's LINE session; the next page opens a new one.
    await Promise.resolve().then(() => forgetLineSession()).catch(() => {});
    setState({ phase: 'done' });
  };
  return { info, state, handleUndo };
}
