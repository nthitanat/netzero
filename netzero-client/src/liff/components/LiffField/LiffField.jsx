import React from 'react';
import styles from './LiffField.module.scss';

// A labelled input. `as`: 'input' (default), 'textarea' or 'select' (options as children).
// onChange receives the new value.
export default function LiffField({ id, label, optional = false, hint, as: Control = 'input', onChange, children, ...rest }) {
  return (
    <div className={styles.Field}>
      <label htmlFor={id} className={styles.Label}>
        {label}{optional && <span className={styles.Optional}> (ไม่บังคับ)</span>}
      </label>
      <Control id={id} className={`${styles.Control} ${styles[Control]}`} aria-describedby={hint ? id + '-hint' : undefined}
        onChange={event => onChange(event.target.value)} {...rest}>{children}</Control>
      {hint && <small id={id + '-hint'} className={styles.Hint}>{hint}</small>}
    </div>
  );
}
