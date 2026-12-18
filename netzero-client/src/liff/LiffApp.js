import { useEffect, useState } from 'react';
import { HashRouter, Route, Routes } from 'react-router-dom';
import * as liffSdk from './liffSdk';
import SignInGate, { Notice } from './SignInGate';
import LiffReserve from './pages/LiffReserve';
import LiffReservations from './pages/LiffReservations';
import LiffLink from './pages/LiffLink';
import LiffUndo from './pages/LiffUndo';
import LiffAsemComplete from './pages/LiffAsemComplete';
import { SOMETHING_WRONG } from './liffMessages';
import { isLiffPath } from './liffBase';
import { hashRouteFromLiffState } from './liffPaths';

// The LIFF pages: their own router and in-memory session, outside the website's AuthProvider.
// They start only under /liff/, where nginx serves the strict content security policy (7.4).
// The shell only starts the SDK; each page signs in, because the Reserve page must check its
// order ticket before any sign-in (6.10).
const OPEN_FROM_LINE = 'Open this page from LINE';

// After init: a page still on the bare endpoint with the route in liff.state moves to that hash
// route (Task 19 confirms what LINE does). The query, which holds the ticket, is dropped.
function landOnLiffState() {
  if (window.location.hash) return;
  const route = hashRouteFromLiffState(window.location.search);
  if (route) window.history.replaceState(null, '', window.location.pathname + route);
}

function LiffShell() {
  const [state, setState] = useState({ phase: 'loading' });
  useEffect(() => {
    let live = true;
    (async () => liffSdk.init(process.env.REACT_APP_LINE_LIFF_ID))()
      .then(() => { if (live) { landOnLiffState(); setState({ phase: 'ready' }); } },
        () => { if (live) setState({ phase: 'error' }); });
    return () => { live = false; };
  }, []);

  if (state.phase === 'loading') return <Notice testId="liff-loading">Opening…</Notice>;
  if (state.phase === 'error') return <Notice testId="liff-error">{SOMETHING_WRONG}</Notice>;
  return (
    <HashRouter>
      <Routes>
        <Route path="/liff/reserve" element={<LiffReserve />} />
        <Route path="/liff/reservations" element={<LiffReservations />} />
        <Route path="/liff/link" element={<LiffLink />} />
        <Route path="/liff/undo" element={<LiffUndo />} />
        <Route path="/auth/asem-complete" element={<LiffAsemComplete />} />
        <Route path="*" element={<SignInGate><Notice testId="liff-signed-in">Signed in with LINE.</Notice></SignInGate>} />
      </Routes>
    </HashRouter>
  );
}

export default function LiffApp() {
  if (!isLiffPath()) return <Notice testId="liff-refused">{OPEN_FROM_LINE}</Notice>;
  return <LiffShell />;
}
