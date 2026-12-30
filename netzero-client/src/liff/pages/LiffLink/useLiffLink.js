import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useLiffDeps } from '../../liffDeps';
import { safeNext } from '../../liffPaths';
import { ASEM_UNAVAILABLE, isRateLimited, passwordSignInMessage } from '../../liffMessages';
import useWhatMoves from './useWhatMoves';

// The password goes straight to the login route; the resulting website pair stays in this
// page's memory for one connect call and is then signed out.
export default function useLiffLink() {
  const { connect, asem } = useLiffDeps();
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const next = safeNext(query.get('next'));
  const moves = useWhatMoves();
  const [form, setForm] = useState({ email: '', password: '' });
  const [state, setState] = useState({ phase: 'form' });
  const busy = useRef(false);

  // As on the first visit: a page the browser kept while ASEM was open must not stay disabled.
  useEffect(() => {
    const onPageShow = event => {
      if (!event.persisted) return;
      busy.current = false;
      setState(current => (current.busy ? { phase: 'form' } : current));
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  const handleChange = field => value => setForm(current => ({ ...current, [field]: value }));
  const handleSignIn = async event => {
    event.preventDefault();
    if (busy.current || state.locked) return;
    busy.current = true;
    setState({ phase: 'form', busy: true });
    try {
      const pair = await connect.passwordSignIn({ email: form.email.trim(), password: form.password });
      setForm(current => ({ ...current, password: '' }));
      setState({ phase: 'confirm', pair });
    } catch (error) {
      // After a 429 the form goes away: the person waits rather than pressing again.
      setState({ phase: 'form', message: passwordSignInMessage(error), locked: isRateLimited(error) });
    } finally {
      busy.current = false;
    }
  };
  const handleAsem = async () => {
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
  const handleStartOver = () => setState({ phase: 'form' });
  // The page it opens shows the account choices to someone who has no account yet.
  const handleBack = () => navigate(next || '/liff/reservations');

  return { next, moves, form, state, handleChange, handleSignIn, handleAsem: asem.enabled ? handleAsem : null,
    handleStartOver, handleBack };
}
