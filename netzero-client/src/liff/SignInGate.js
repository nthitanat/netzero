import { useEffect, useState } from 'react';
import AccountNotice from './AccountNotice';
import ConnectBanner from './ConnectBanner';
import { useLiffDeps } from './liffDeps';
import { codeOf, isRateLimited, signInMessage } from './liffMessages';

export function Notice({ children, testId }) {
  return <main className="liff-notice" data-testid={testId}><p>{children}</p></main>;
}

// Signs in with LINE, shows the account notice to someone new, and renders `children` once
// there is a session, under the connect banner (6.13). Nothing is retried automatically.
export default function SignInGate({ children, offerConnect }) {
  const { signInWithLine, createLineAccount } = useLiffDeps();
  const [state, setState] = useState({ phase: 'loading' });

  useEffect(() => {
    let live = true;
    signInWithLine().then(result => { if (live) setState({ phase: result.status }); },
      error => { if (live) setState({ phase: 'error', message: signInMessage(error) }); });
    return () => { live = false; };
  }, [signInWithLine]);

  const createAccount = async contact => {
    setState({ phase: 'needs-account', busy: true });
    try {
      await createLineAccount(contact);
      setState({ phase: 'signed-in' });
    } catch (error) {
      // After a 429 or a refusal the buttons go away: pressing again cannot help.
      if (isRateLimited(error) || codeOf(error) === 'FORBIDDEN') setState({ phase: 'error', message: signInMessage(error) });
      else setState({ phase: 'needs-account', message: signInMessage(error) });
    }
  };

  if (state.phase === 'loading') return <Notice testId="liff-loading">Signing in with LINE…</Notice>;
  if (state.phase === 'error') return <Notice testId="liff-error">{state.message}</Notice>;
  if (state.phase === 'needs-account') {
    return <AccountNotice onContinue={createAccount} busy={state.busy} message={state.message} />;
  }
  return <><ConnectBanner offerConnect={offerConnect} />{children}</>;
}
