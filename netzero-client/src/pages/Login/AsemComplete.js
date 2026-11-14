import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { completeAsemLogin } from '../../api/asemLogin';
import { safeReturnTarget } from './returnTarget';

export default function AsemComplete() {
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const completion = useRef(null);
  useEffect(() => {
    let live = true;
    completion.current ||= completeAsemLogin({ code: query.get('code'), state: query.get('state') });
    completion.current.then(destination => {
      if (live) navigate(safeReturnTarget(destination) || '/market', { replace: true });
    }).catch(failure => {
      if (live) setError(failure.message);
    });
    return () => { live = false; };
  }, [query, navigate]);
  return <main>
    <h1>ASEM sign-in</h1>
    {error ? <><p role="alert">{error}</p><Link to="/login" replace>Return to sign-in</Link></>
      : <p role="status">Completing sign-in…</p>}
  </main>;
}
