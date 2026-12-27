import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiffDeps } from './liffDeps';

// Notice 2 (design 6.13): for 7 days after a connect, LIFF pages say which account this LINE is
// connected to, with "Not you? Undo". Rendered only once the page has a LINE session. The
// status is read once; a failure shows nothing and is not retried. Undo from here sends no
// undo id: the server undoes the newest open record for the verified LINE id (R-13).
// With `offerConnect`, someone using LINE only sees how to connect an account later instead.
export default function ConnectBanner({ offerConnect = false }) {
  const { api } = useLiffDeps();
  const [offer, setOffer] = useState(null);
  const [lineOnly, setLineOnly] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => api.status()).then(status => {
      if (!live) return;
      if (status?.undoOffer) setOffer({ maskedAccount: status.maskedAccount });
      setLineOnly(Boolean(status?.isLinked && !status.maskedAccount));
    }, () => {});
    return () => { live = false; };
  }, [api]);
  if (!offer) {
    return offerConnect && lineOnly ? (
      <aside className="liff-connect-banner">
        <span>Have a NetZero or ASEM account?</span>
        {' '}<Link to="/liff/link?next=/liff/reservations">Connect it to this LINE</Link>
      </aside>
    ) : null;
  }
  return (
    <aside className="liff-connect-banner" role="status" data-testid="liff-connect-banner">
      <span>{offer.maskedAccount ? `This LINE is connected to ${offer.maskedAccount}` : 'This LINE is connected to a NetZero account'}</span>
      {' '}<Link to="/liff/undo">Not you? Undo</Link>
    </aside>
  );
}
