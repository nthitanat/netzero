import React from 'react';
import styles from './LiffLoading.module.scss';

// The same outline for every wait, so opening a page does not flicker between messages.
export default function LiffLoading({ children }) {
  return (
    <main className={styles.Container} data-testid="liff-loading">
      <p className={styles.Text} role="status">{children}</p>
      <div aria-hidden="true">
        <div className={styles.Row}><span className={styles.Picture} /><span className={styles.Line} /></div>
        <span className={styles.Block} />
        <span className={styles.Block} />
        <span className={styles.Block} />
      </div>
    </main>
  );
}
