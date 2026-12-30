import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useLiffDeps } from '../../liffDeps';
import { ASEM_UNAVAILABLE, codeOf, contactMessage, isRateLimited, signInMessage } from '../../liffMessages';

// Phases: loading, error, needs-account (the three choices), details (right after a new account),
// signed-in. Nothing is retried automatically.
export default function useSignInGate() {
  const { api, asem, signInWithLine, createLineAccount } = useLiffDeps();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [state, setState] = useState({ phase: 'loading' });
  // A ref, so a second press is refused before React renders the disabled buttons.
  const inFlight = useRef(false);

  useEffect(() => {
    let live = true;
    signInWithLine().then(result => { if (live) setState({ phase: result.status }); },
      error => { if (live) setState({ phase: 'error', message: signInMessage(error) }); });
    return () => { live = false; };
  }, [signInWithLine]);

  // The ASEM sign-in leaves the page with its choices disabled. A browser that kept the page shows it
  // again as it was, so the choices are opened again.
  useEffect(() => {
    const onPageShow = event => {
      if (!event.persisted) return;
      inFlight.current = false;
      setState(current => (current.phase === 'needs-account' ? { phase: 'needs-account' } : current));
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  const once = work => async (...args) => {
    if (inFlight.current) return;
    inFlight.current = true;
    try { await work(...args); } finally { inFlight.current = false; }
  };

  const handleCreate = once(async () => {
    setState({ phase: 'needs-account', busy: true });
    try {
      try {
        await createLineAccount();
      } catch (error) {
        // The account exists already: an earlier press worked but its answer was lost.
        if (codeOf(error) !== 'CONFLICT' || (await signInWithLine()).status !== 'signed-in') throw error;
      }
      setState({ phase: 'details' });
    } catch (error) {
      // After a 429 or a refusal the choices go away: pressing again cannot help.
      if (isRateLimited(error) || codeOf(error) === 'FORBIDDEN') setState({ phase: 'error', message: signInMessage(error) });
      else setState({ phase: 'needs-account', message: signInMessage(error) });
    }
  });
  const here = pathname + search;
  const handleNetZero = () => navigate('/liff/link?next=' + encodeURIComponent(here));
  const handleAsem = once(async () => {
    setState({ phase: 'needs-account', busy: true });
    try { await asem.start({ next: here }); } catch { setState({ phase: 'needs-account', message: ASEM_UNAVAILABLE }); }
  });

  const handleSkip = () => setState({ phase: 'signed-in' });
  const handleSaveDetails = once(async details => {
    if (Object.values(details).some(Boolean)) {
      setState({ phase: 'details', busy: true });
      try {
        await api.saveContact(details);
      } catch (error) {
        setState({ phase: 'details', message: contactMessage(error), canSkip: true });
        return;
      }
    }
    setState({ phase: 'signed-in' });
  });

  return { state, handleCreate, handleNetZero, handleAsem: asem.enabled ? handleAsem : null, handleSaveDetails, handleSkip };
}
