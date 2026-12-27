import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import ConnectBanner from '../ConnectBanner';
import { useLiffDeps } from '../liffDeps';
import { safeNext } from '../liffPaths';
import {
  ASEM_UNAVAILABLE, connectMessage, isRateLimited, isUnknownResult, LINKED_ALREADY, NOTHING_MOVES, passwordSignInMessage,
  SELLERS_SEE_AFTER_CONNECT
} from '../liffMessages';

// #/liff/link (design 6.4, 7.4): connect an existing NetZero or ASEM account to this LINE.
// The password goes straight to the login route; the resulting website pair stays in this
// page's memory for one connect call and is then signed out. It has no Unlink control:
// unlinking needs the password on the website (7.5).

// What a connect would move: the orders of this LINE's automatic account, if it has one.
export function useWhatMoves() {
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

function MovesList({ moves }) {
  if (moves.phase === 'loading') return <p>Checking your LINE orders…</p>;
  if (moves.phase === 'unknown') {
    return <p>Any orders made with your LINE-only account will move to this account.</p>;
  }
  if (moves.orders.length === 0) return <p>{NOTHING_MOVES}</p>;
  return (
    <>
      <p>These orders made with LINE will move to this account:</p>
      <ul data-testid="liff-moving-orders">
        {moves.orders.map(order => (
          <li key={order.reservation_id}>
            <span>#{order.reservation_id}</span> <strong>{order.product?.title}</strong> <span>{`× ${order.quantity}`}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

const accountText = user => {
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
  if (name && user?.email) return `${name} (${user.email})`;
  return name || user?.email || 'your NetZero account';
};

// Confirm, connect, sign the temporary session out, sign in with LINE again, then "Linked".
// Shared by the password form and the ASEM return.
export function ConnectSteps({ pair, moves, next, onCancel }) {
  const { sdk, connect, renewLineSession } = useLiffDeps();
  const navigate = useNavigate();
  const [state, setState] = useState({ phase: 'confirm' });
  const busy = useRef(false);
  const signOut = () => Promise.resolve().then(() => connect.signOut(pair)).catch(() => {});

  const cancel = () => {
    if (busy.current) return;
    signOut();
    onCancel();
  };
  const confirm = async () => {
    if (busy.current) return;
    busy.current = true;
    setState({ phase: 'connecting' });
    try {
      // The ID token must be at most 5 minutes old (6.4); this may re-run LINE login.
      await connect.link(pair, await sdk.freshIdToken());
    } catch (error) {
      // Sent once and never retried; the temporary session ends either way.
      await signOut();
      setState({ phase: 'failed', message: connectMessage(error),
        again: !isRateLimited(error) && !isUnknownResult(error) });
      return;
    }
    await signOut();
    await Promise.resolve().then(() => renewLineSession()).catch(() => {});
    setState({ phase: 'linked' });
  };

  if (state.phase === 'linked') {
    return (
      <main className="liff-page" data-testid="liff-linked">
        <ConnectBanner />
        <h1>Linked</h1>
        <p>{`Your LINE is now connected to ${accountText(pair.user)}.`}</p>
        {next ? <button type="button" onClick={() => navigate(next, { replace: true })}>Continue</button>
          : <Link to="/liff/reservations" replace>My reservations</Link>}
      </main>
    );
  }
  if (state.phase === 'failed') {
    return (
      <main className="liff-page" data-testid="liff-connect-failed">
        <p role="alert">{state.message}</p>
        {state.again && <button type="button" onClick={onCancel}>Start again</button>}
      </main>
    );
  }
  const connecting = state.phase === 'connecting';
  return (
    <main className="liff-page" data-testid="liff-connect-confirm">
      <h1>Connect LINE to this account?</h1>
      <p>{accountText(pair.user)}</p>
      <MovesList moves={moves} />
      <p>{SELLERS_SEE_AFTER_CONNECT}</p>
      <button type="button" onClick={confirm} disabled={connecting || moves.phase === 'loading'}>Connect</button>
      <button type="button" onClick={cancel} disabled={connecting}>Cancel</button>
    </main>
  );
}

export default function LiffLink() {
  const { connect, asem } = useLiffDeps();
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const next = safeNext(query.get('next'));
  const moves = useWhatMoves();
  const [form, setForm] = useState({ email: '', password: '' });
  const [state, setState] = useState({ phase: 'form' });
  const busy = useRef(false);

  const signIn = async event => {
    event.preventDefault();
    if (busy.current || state.locked) return;
    busy.current = true;
    setState({ phase: 'form', busy: true });
    try {
      const pair = await connect.passwordSignIn({ email: form.email.trim(), password: form.password });
      setForm(current => ({ ...current, password: '' }));
      setState({ phase: 'confirm', pair });
    } catch (error) {
      // After a 429 the button goes away: the person waits rather than pressing again.
      setState({ phase: 'form', message: passwordSignInMessage(error), locked: isRateLimited(error) });
    } finally {
      busy.current = false;
    }
  };
  const startAsem = async () => {
    if (busy.current) return;
    busy.current = true;
    setState({ phase: 'form', busy: true });
    try {
      await asem.start({ next });
    } catch {
      busy.current = false;
      setState({ phase: 'form', message: ASEM_UNAVAILABLE });
    }
  };

  if (state.phase === 'confirm') {
    return <ConnectSteps pair={state.pair} moves={moves} next={next}
      onCancel={() => setState({ phase: 'form' })} />;
  }
  if (moves.phase === 'connected') {
    return (
      <main className="liff-page" data-testid="liff-link">
        <ConnectBanner />
        <p>{LINKED_ALREADY(moves.connectedTo)}</p>
        <p>To connect a different account, disconnect this one on the NetZero website first.</p>
      </main>
    );
  }
  const change = field => event => setForm(current => ({ ...current, [field]: event.target.value }));
  return (
    <main className="liff-page" data-testid="liff-link">
      <h1>Connect your NetZero account</h1>
      <p>Sign in to the NetZero account you want to use from LINE.</p>
      {state.message && <p role="alert">{state.message}</p>}
      {!state.locked && (
        <>
          <form onSubmit={signIn}>
            <fieldset disabled={Boolean(state.busy)}>
              <label htmlFor="liff-link-email">Email</label>
              <input id="liff-link-email" type="email" autoComplete="email" required value={form.email} onChange={change('email')} />
              <label htmlFor="liff-link-password">Password</label>
              <input id="liff-link-password" type="password" autoComplete="current-password" required
                value={form.password} onChange={change('password')} />
              <button type="submit">Sign in</button>
            </fieldset>
          </form>
          {asem.enabled && <button type="button" onClick={startAsem} disabled={Boolean(state.busy)}>Sign in with ASEM</button>}
        </>
      )}
      {/* The page it opens shows the account notice, which is what creates the account. */}
      {moves.needsAccount && (
        <>
          <p>No NetZero or ASEM account?</p>
          <button type="button" disabled={Boolean(state.busy)}
            onClick={() => navigate(next || '/liff/reservations')}>Continue with LINE only</button>
        </>
      )}
    </main>
  );
}
