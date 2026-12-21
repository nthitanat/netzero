import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Notice } from '../SignInGate';
import { useLiffDeps } from '../liffDeps';
import { isUndoId } from '../liffPaths';
import { NOTHING_TO_UNDO, UNDO_INVALID_LINK, undoMessage } from '../liffMessages';

// #/liff/undo (design 6.13, ruling R-13). From the LINE notice it carries `?change=<undoId>`;
// from the banner it has no id, and the server undoes the newest open record for the verified
// LINE id. Undo needs only a fresh LINE ID token, so it works whatever the page's session is.
export default function LiffUndo() {
  const [query] = useSearchParams();
  const change = query.get('change');
  if (change !== null && !isUndoId(change)) return <Notice testId="liff-undo-invalid">{UNDO_INVALID_LINK}</Notice>;
  return <UndoPage undoId={change || undefined} />;
}

function UndoPage({ undoId }) {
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

  const masked = info.status?.maskedAccount || null;
  const undo = async () => {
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

  if (info.phase === 'loading') return <Notice testId="liff-loading">Checking your LINE connection…</Notice>;
  if (state.phase === 'done') {
    return (
      <main className="liff-page" data-testid="liff-undone">
        <h1>Undone</h1>
        <p>{`Undone. This LINE is no longer connected to ${masked || 'that account'}.`}</p>
        <Link to="/liff/reservations" replace>My reservations</Link>
      </main>
    );
  }
  if (state.phase === 'failed') {
    return <main className="liff-page" data-testid="liff-undo-failed"><p role="alert">{state.message}</p></main>;
  }
  if (!undoId && info.status && !info.status.undoOffer) return <Notice testId="liff-undo-none">{NOTHING_TO_UNDO}</Notice>;
  return (
    <main className="liff-page" data-testid="liff-undo">
      <h1>Undo the LINE connection</h1>
      <p>{masked ? `This LINE is connected to ${masked}.` : 'This LINE is connected to a NetZero account.'}</p>
      <p>Undo disconnects it. Orders that moved to that account when you connected go back to your LINE account.
        Orders made since then stay where they are.</p>
      <button type="button" onClick={undo} disabled={state.phase === 'busy'}>Undo</button>
    </main>
  );
}
