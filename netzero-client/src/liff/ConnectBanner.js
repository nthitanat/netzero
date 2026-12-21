import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiffDeps } from './liffDeps';

// Notice 2 (design 6.13): for 7 days after a connect, LIFF pages say which account this LINE is
// connected to, with "Not you? Undo". Rendered only once the page has a LINE session. The
// status is read once; a failure shows nothing and is not retried. Undo from here sends no
// undo id: the server undoes the newest open record for the verified LINE id (R-13).
export default function ConnectBanner() {
  const { api } = useLiffDeps();
  const [offer, setOffer] = useState(null);
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => api.status()).then(status => {
      if (live && status?.undoOffer) setOffer({ maskedAccount: status.maskedAccount });
    }, () => {});
    return () => { live = false; };
  }, [api]);
  if (!offer) return null;
  return (
    <aside className="liff-connect-banner" role="status" data-testid="liff-connect-banner">
      <span>{offer.maskedAccount ? `This LINE is connected to ${offer.maskedAccount}` : 'This LINE is connected to a NetZero account'}</span>
      {' '}<Link to="/liff/undo">Not you? Undo</Link>
    </aside>
  );
}
