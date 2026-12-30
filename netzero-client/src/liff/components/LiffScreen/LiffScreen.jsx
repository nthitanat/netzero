import React from 'react';
import styles from './LiffScreen.module.scss';

// One LIFF page: content that scrolls, and an optional footer that stays at the bottom.
export default function LiffScreen({ title, lead, footer, testId, children }) {
  return (
    <main className={styles.Screen} data-testid={testId}>
      <div className={styles.Content}>
        {title && <h1 className={styles.Title}>{title}</h1>}
        {lead && <p className={styles.Lead}>{lead}</p>}
        {children}
      </div>
      {footer && <div className={styles.Footer}>{footer}</div>}
    </main>
  );
}
