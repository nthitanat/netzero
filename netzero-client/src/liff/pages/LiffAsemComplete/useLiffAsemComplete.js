import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiffDeps } from '../../liffDeps';

// Exchanges the ASEM code once for a website pair kept in memory only.
export default function useLiffAsemComplete() {
  const { asem } = useLiffDeps();
  const [query] = useSearchParams();
  const [state, setState] = useState({ phase: 'completing' });
  const completion = useRef(null);

  useEffect(() => {
    let live = true;
    completion.current ||= Promise.resolve().then(() => asem.complete({ code: query.get('code'), state: query.get('state') }));
    completion.current.then(({ pair, next }) => { if (live) setState({ phase: 'confirm', pair, next }); },
      error => { if (live) setState({ phase: 'failed', next: error?.next || null }); });
    return () => { live = false; };
  }, [asem, query]);
  return state;
}
