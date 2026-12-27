import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import LineIdField from './LineIdField';
import { ADDRESS_MAX, contactProblem, normalizeContact, PHONE_MAX } from './contactFields';
import { SELLERS_SEE } from './liffMessages';

// Shown to a LINE user with no NetZero account yet (design 6.4). Continue is the only
// thing that creates an account; every contact field may stay blank.
export const ACCOUNT_NOTICE = "We'll create a NetZero buyer account for your LINE";

export default function AccountNotice({ onContinue, busy = false, message = '' }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [contact, setContact] = useState({ phoneNumber: '', address: '', contactLineId: '' });
  const [problem, setProblem] = useState(null);
  const change = field => value => {
    setContact(current => ({ ...current, [field]: value }));
    setProblem(null);
  };
  const submit = event => {
    event.preventDefault();
    if (busy) return;
    const details = normalizeContact(contact);
    const found = contactProblem(details);
    setProblem(found);
    if (!found) onContinue(details);
  };
  const haveAccount = () =>
    navigate('/liff/link?next=' + encodeURIComponent(location.pathname + location.search));
  const alert = problem || message;
  return (
    <main className="liff-notice" data-testid="liff-needs-account">
      <p>{ACCOUNT_NOTICE}</p>
      <p>You can reserve and see your reservations with it. You can connect an existing NetZero or ASEM account later.</p>
      <form onSubmit={submit}>
        <fieldset disabled={busy} className="liff-form-fields">
          <label htmlFor="liff-contact-phone">Phone number (optional)</label>
          <input id="liff-contact-phone" type="tel" autoComplete="tel" maxLength={PHONE_MAX} value={contact.phoneNumber}
            onChange={event => change('phoneNumber')(event.target.value)} />
          <label htmlFor="liff-contact-address">Address (optional)</label>
          <textarea id="liff-contact-address" rows={3} maxLength={ADDRESS_MAX} value={contact.address}
            onChange={event => change('address')(event.target.value)} />
          <LineIdField id="liff-contact-line-id" value={contact.contactLineId} onChange={change('contactLineId')} />
        </fieldset>
        <p>{SELLERS_SEE}</p>
        {alert && <p role="alert">{alert}</p>}
        <button type="submit" disabled={busy}>Continue</button>
      </form>
      <button type="button" onClick={haveAccount} disabled={busy}>I already have an account</button>
    </main>
  );
}
