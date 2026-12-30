import { useState } from 'react';
import { contactProblem, normalizeContact } from '../../contactFields';

// The typed contact details. `onSave` receives normalised values and only when they are valid.
export default function useContactForm({ initial, busy, onSave }) {
  const [contact, setContact] = useState({ phoneNumber: '', address: '', contactLineId: '', ...initial });
  const [problem, setProblem] = useState(null);

  const handleChange = field => value => {
    setContact(current => ({ ...current, [field]: value }));
    setProblem(null);
  };
  const handleSubmit = event => {
    event.preventDefault();
    if (busy) return;
    const details = normalizeContact(contact);
    const found = contactProblem(details);
    setProblem(found);
    if (!found) onSave(details);
  };
  return { contact, problem, handleChange, handleSubmit };
}
