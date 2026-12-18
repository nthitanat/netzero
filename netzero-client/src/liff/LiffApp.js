import { useEffect, useState } from 'react';
import { HashRouter, Route, Routes } from 'react-router-dom';
import * as liffSdk from './liffSdk';
import { signInWithLine, TOO_MANY_ATTEMPTS } from './liffSession';

// The LIFF pages: their own router and in-memory session, outside the website's AuthProvider.
// They start only under /liff/, where nginx serves the strict content security policy (7.4).
const OPEN_FROM_LINE = 'Open this page from LINE';
const SOMETHING_WRONG = 'Something went wrong. Please close this page and open it again from LINE.';

function Notice({ children, testId }) {
  return <main className="liff-notice" data-testid={testId}><p>{children}</p></main>;
}

function LiffShell() {
  const [state, setState] = useState({ phase: 'loading' });
  useEffect(() => {
    let live = true;
    (async () => {
      await liffSdk.init(process.env.REACT_APP_LINE_LIFF_ID);
      return signInWithLine();
    })().then(result => { if (live) setState({ phase: result.status }); },
      error => {
        if (live) setState({ phase: 'error', message: error?.code === 'AUTH_OVERLOADED' ? TOO_MANY_ATTEMPTS : SOMETHING_WRONG });
      });
    return () => { live = false; };
  }, []);

  if (state.phase === 'loading') return <Notice testId="liff-loading">Signing in with LINE…</Notice>;
  if (state.phase === 'error') return <Notice testId="liff-error">{state.message}</Notice>;
  if (state.phase === 'needs-account') {
    return <Notice testId="liff-needs-account">This LINE account is not connected to NetZero yet.</Notice>;
  }
  return (
    <HashRouter>
      <Routes>
        <Route path="*" element={<Notice testId="liff-signed-in">Signed in with LINE.</Notice>} />
      </Routes>
    </HashRouter>
  );
}

export default function LiffApp() {
  if (!window.location.pathname.startsWith('/liff/')) return <Notice testId="liff-refused">{OPEN_FROM_LINE}</Notice>;
  return <LiffShell />;
}
