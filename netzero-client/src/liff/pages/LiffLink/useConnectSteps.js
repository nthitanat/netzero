import { useRef, useState } from 'react';
import { useLiffDeps } from '../../liffDeps';
import { connectMessage, isRateLimited, isUnknownResult } from '../../liffMessages';

// Confirm, connect, sign the temporary session out, sign in with LINE again, then "linked".
export default function useConnectSteps({ pair, onCancel }) {
  const { sdk, connect, renewLineSession } = useLiffDeps();
  const [state, setState] = useState({ phase: 'confirm' });
  const busy = useRef(false);
  const signOut = () => Promise.resolve().then(() => connect.signOut(pair)).catch(() => {});

  const handleCancel = () => {
    if (busy.current) return;
    signOut();
    onCancel();
  };
  const handleConfirm = async () => {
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
  return { state, handleCancel, handleConfirm };
}
