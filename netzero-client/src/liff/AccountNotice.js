import { useLocation, useNavigate } from 'react-router-dom';

// Shown to a LINE user with no NetZero account yet (design 6.4). Continue is the only
// thing that creates an account.
export const ACCOUNT_NOTICE = "We'll create a NetZero buyer account for your LINE";

export default function AccountNotice({ onContinue, busy = false, message = '' }) {
  const navigate = useNavigate();
  const location = useLocation();
  const haveAccount = () =>
    navigate('/liff/link?next=' + encodeURIComponent(location.pathname + location.search));
  return (
    <main className="liff-notice" data-testid="liff-needs-account">
      <p>{ACCOUNT_NOTICE}</p>
      <p>You can reserve and see your reservations with it. You can connect an existing NetZero or ASEM account later.</p>
      {message && <p role="alert">{message}</p>}
      <button type="button" onClick={onContinue} disabled={busy}>Continue</button>
      <button type="button" onClick={haveAccount} disabled={busy}>I already have an account</button>
    </main>
  );
}
