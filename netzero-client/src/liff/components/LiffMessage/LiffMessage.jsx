import React from 'react';
import GoogleIcon from '../../../components/common/GoogleIcon/GoogleIcon';
import LiffButton from '../LiffButton/LiffButton';
import useBackToLine from '../../useBackToLine';
import styles from './LiffMessage.module.scss';

const ICONS = { success: 'check', info: 'schedule', person: 'person', error: 'info' };

// A whole-page message. `message` is text, or { title, text }. Without `actions` it offers the way
// back to the chat, when the page was opened inside LINE.
export default function LiffMessage({ tone = 'info', message, actions, testId, role, children }) {
  const backToLine = useBackToLine();
  const { title, text } = typeof message === 'string' ? { text: message } : message;
  return (
    <main className={styles.Container} data-testid={testId}>
      <span className={`${styles.Icon} ${styles[tone]}`} aria-hidden="true"><GoogleIcon iconType={ICONS[tone]} size="large" /></span>
      <div role={role}>
        {title && <h1 className={styles.Title}>{title}</h1>}
        {text && <p className={styles.Text}>{text}</p>}
      </div>
      {children}
      {actions !== undefined ? actions && <div className={styles.Actions}>{actions}</div>
        : backToLine && <div className={styles.Actions}><LiffButton onClick={backToLine}>กลับไปที่ LINE</LiffButton></div>}
    </main>
  );
}
