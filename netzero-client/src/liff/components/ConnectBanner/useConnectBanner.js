import { useEffect, useState } from 'react';
import { useLiffDeps } from '../../liffDeps';

// The status is read once; a failure shows nothing and is not retried.
export default function useConnectBanner() {
  const { api } = useLiffDeps();
  const [banner, setBanner] = useState({ offer: null, isLineOnly: false });
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => api.status()).then(status => {
      if (!live) return;
      setBanner({ offer: status?.undoOffer ? { maskedAccount: status.maskedAccount } : null,
        isLineOnly: Boolean(status?.isLinked && !status.maskedAccount) });
    }, () => {});
    return () => { live = false; };
  }, [api]);
  return banner;
}
