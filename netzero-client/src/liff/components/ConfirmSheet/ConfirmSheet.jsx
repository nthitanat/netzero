import React, { useEffect, useRef } from 'react';
import LiffButton from '../LiffButton/LiffButton';
import styles from './ConfirmSheet.module.scss';

// Asks before a step that cannot be taken back. While `busy` it stays open and takes no input.
export default function ConfirmSheet({ title, text, confirmLabel, keepLabel, onConfirm, onClose, busy = false }) {
  const dialog = useRef(null);
  useEffect(() => {
    const opener = document.activeElement;
    dialog.current.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, []);

  const onKeyDown = event => {
    if (event.key === 'Escape' && !busy) onClose();
    if (event.key !== 'Tab') return;
    const buttons = [...dialog.current.querySelectorAll('button:not(:disabled)')];
    const edge = event.shiftKey ? buttons[0] : buttons[buttons.length - 1];
    if (buttons.length && document.activeElement !== edge && document.activeElement !== dialog.current) return;
    event.preventDefault();
    (event.shiftKey ? buttons[buttons.length - 1] : buttons[0])?.focus();
  };

  return (
    <div className={styles.Overlay} onClick={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div ref={dialog} className={styles.Sheet} role="dialog" aria-modal="true" aria-labelledby="liff-sheet-title"
        tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 id="liff-sheet-title" className={styles.Title}>{title}</h2>
        <p className={styles.Text}>{text}</p>
        <div className={styles.Actions}>
          <LiffButton variant="danger" onClick={onConfirm} disabled={busy}>{confirmLabel}</LiffButton>
          <LiffButton variant="text" onClick={onClose} disabled={busy}>{keepLabel}</LiffButton>
        </div>
      </div>
    </div>
  );
}
