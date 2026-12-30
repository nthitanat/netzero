import { useEffect, useState } from 'react';
import { HashRouter, Route, Routes } from 'react-router-dom';
import * as liffSdk from './liffSdk';
import LiffLoading from './components/LiffLoading/LiffLoading';
import LiffMessage from './components/LiffMessage/LiffMessage';
import SignInGate from './components/SignInGate/SignInGate';
import LiffReserve from './pages/LiffReserve/LiffReserve';
import LiffReservations from './pages/LiffReservations/LiffReservations';
import LiffLink from './pages/LiffLink/LiffLink';
import LiffUndo from './pages/LiffUndo/LiffUndo';
import LiffAsemComplete from './pages/LiffAsemComplete/LiffAsemComplete';
import { OPEN_FROM_LINE, SOMETHING_WRONG } from './liffMessages';
import { isLiffPath } from './liffBase';
import { hashRouteFromLiffState } from './liffPaths';
import './LiffApp.module.scss';

// The LIFF pages: their own router and in-memory session, outside the website's AuthProvider.
// They start only under /liff/, where nginx serves the strict content security policy (7.4).
// The shell only starts the SDK; each page signs in, because the Reserve page must check its
// order ticket before any sign-in (6.10).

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

  if (state.phase === 'loading') return <LiffLoading>กำลังเปิด…</LiffLoading>;
  if (state.phase === 'error') return <LiffMessage tone="error" role="alert" testId="liff-error" message={SOMETHING_WRONG} />;
  return (
    <HashRouter>
      <Routes>
        <Route path="/liff/reserve" element={<LiffReserve />} />
        <Route path="/liff/reservations" element={<LiffReservations />} />
        <Route path="/liff/link" element={<LiffLink />} />
        <Route path="/liff/undo" element={<LiffUndo />} />
        <Route path="/auth/asem-complete" element={<LiffAsemComplete />} />
        <Route path="*" element={<SignInGate><LiffMessage tone="success" testId="liff-signed-in" message="เข้าสู่ระบบด้วย LINE แล้ว" /></SignInGate>} />
      </Routes>
    </HashRouter>
  );
}

export default function LiffApp() {
  // The page is served with the website's lang="en"; these pages are Thai.
  useEffect(() => { document.documentElement.lang = 'th'; }, []);
  if (!isLiffPath()) return <LiffMessage testId="liff-refused" message={OPEN_FROM_LINE} />;
  return <LiffShell />;
}
