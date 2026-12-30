import React from 'react';
import LiffButton from '../LiffButton/LiffButton';
import LiffMessage from '../LiffMessage/LiffMessage';
import styles from './AccountChoice.module.scss';

// Someone new to NetZero on this LINE chooses an account (user ruling 2026-12-30): only the first
// choice is a boxed button, and it is the only one that creates an account.
export default function AccountChoice({ onCreate, onNetZero, onAsem, busy = false, message }) {
  return (
    <LiffMessage tone="person" testId="liff-needs-account"
      message={{ title: 'เริ่มใช้งานครั้งแรก', text: 'เลือกบัญชีที่จะใช้จองสินค้าผ่าน LINE' }}
      actions={(
        <>
          {message && <p role="alert" className={styles.Alert}>{message}</p>}
          <LiffButton onClick={onCreate} disabled={busy}>สร้างบัญชีใหม่ด้วยไลน์นี้เลย</LiffButton>
          <LiffButton variant="text" onClick={onNetZero} disabled={busy}>เป็นสมาชิก NetZero อยู่แล้ว</LiffButton>
          {onAsem && <LiffButton variant="text" onClick={onAsem} disabled={busy}>เป็นสมาชิก ASEMLLLHUB อยู่แล้ว</LiffButton>}
        </>
      )} />
  );
}
