import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { axiosInstance } from '../../api/client';
import { createLineApi } from '../../api/line';
import styles from './LineSection.module.scss';

const formatDate = value => {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
};

// The server's message is written to be shown; anything else gets a generic line.
const messageOf = error => {
  const message = error?.response?.data?.message;
  return typeof message === 'string' && message ? message : 'LINE could not be unlinked. Try again later.';
};

/**
 * Website-only LINE link status with a password-confirmed unlink (design 6.4). Renders nothing
 * unless the signed-in account has a LINE link. The password lives only in this form's state
 * while it is open, and is cleared as soon as the request ends. A failed or rate-limited unlink
 * is never retried automatically.
 */
export default function LineSection() {
  const api = useMemo(() => createLineApi(axiosInstance), []);
  const [status, setStatus] = useState(null);
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      setStatus(await api.status());
    } catch {
      setStatus(null);
    }
  }, [api]);

  useEffect(() => { refresh(); }, [refresh]);

  const submit = async event => {
    event.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError('');
    try {
      await api.unlink(password);
      setAsking(false);
      setPassword('');
      await refresh();
    } catch (failure) {
      setPassword('');
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    setAsking(false);
    setPassword('');
    setError('');
  };

  if (!status?.isLinked) return null;
  const since = formatDate(status.linkedAt);

  return (
    <div className={styles.lineSection}>
      <h2 className={styles.title}>LINE</h2>
      <p>
        LINE is connected to this account
        {status.maskedAccount ? ' (' + status.maskedAccount + ')' : ''}
        {since ? ' since ' + since : ''}.
      </p>
      {!asking ? (
        <button type="button" className={styles.button} onClick={() => setAsking(true)}>Unlink LINE</button>
      ) : (
        <form onSubmit={submit} className={styles.form}>
          <label htmlFor="line-unlink-password">Password</label>
          <input
            id="line-unlink-password"
            type="password"
            autoComplete="current-password"
            value={password}
            disabled={busy}
            onChange={event => setPassword(event.target.value)}
          />
          <div className={styles.actions}>
            <button type="submit" className={styles.button} disabled={busy || !password}>Confirm unlink</button>
            <button type="button" className={styles.secondary} disabled={busy} onClick={cancel}>Cancel</button>
          </div>
        </form>
      )}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </div>
  );
}
