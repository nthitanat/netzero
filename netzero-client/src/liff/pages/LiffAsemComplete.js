import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Notice } from '../SignInGate';
import { useLiffDeps } from '../liffDeps';
import { ASEM_OPEN_IN_BROWSER, ASEM_START_AGAIN } from '../liffMessages';
import { ConnectSteps, useWhatMoves } from './LiffLink';
import { liffPageUrl } from '../liffBase';

// #/auth/asem-complete inside LIFF (design 6.7, 7.4): ASEM returns here with the `liff-link`
// target. The page exchanges the code for a website pair kept in memory only, then shows the
// same confirm and connect steps as #/liff/link, without reloading. If ASEM cannot complete
// inside LINE, the accepted fallback is the phone's own browser.
export default function LiffAsemComplete() {
  const { sdk, asem } = useLiffDeps();
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const moves = useWhatMoves();
  const [state, setState] = useState({ phase: 'completing' });
  const completion = useRef(null);

  useEffect(() => {
    let live = true;
    completion.current ||= Promise.resolve().then(() => asem.complete({ code: query.get('code'), state: query.get('state') }));
    completion.current.then(({ pair, next }) => { if (live) setState({ phase: 'confirm', pair, next }); },
      () => { if (live) setState({ phase: 'failed' }); });
    return () => { live = false; };
  }, [asem, query]);

  if (state.phase === 'completing') return <Notice testId="liff-loading">Completing ASEM sign-in…</Notice>;
  if (state.phase === 'failed') {
    if (sdk.isInClient()) {
      return (
        <main className="liff-page" data-testid="liff-asem-failed">
          <p role="alert">{ASEM_OPEN_IN_BROWSER}</p>
          <button type="button" onClick={() => sdk.openInBrowser(liffPageUrl('#/liff/link'))}>Open in browser</button>
        </main>
      );
    }
    return (
      <main className="liff-page" data-testid="liff-asem-failed">
        <p role="alert">{ASEM_START_AGAIN}</p>
        <Link to="/liff/link" replace>Start again</Link>
      </main>
    );
  }
  return <ConnectSteps pair={state.pair} moves={moves} next={state.next}
    onCancel={() => navigate(state.next ? '/liff/link?next=' + encodeURIComponent(state.next) : '/liff/link', { replace: true })} />;
}
