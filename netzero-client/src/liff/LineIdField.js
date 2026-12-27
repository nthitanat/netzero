// The LINE ID a buyer may type for sellers, on the account notice and the Reserve form.
export default function LineIdField({ id, value, onChange }) {
  return (
    <>
      <label htmlFor={id}>Your LINE ID (optional)</label>
      <input id={id} type="text" autoCapitalize="none" autoCorrect="off" spellCheck="false" value={value}
        aria-describedby={id + '-hint'} onChange={event => onChange(event.target.value)} />
      <small id={id + '-hint'}>Find it in LINE under Settings &gt; Profile. It is not your display name.</small>
    </>
  );
}
