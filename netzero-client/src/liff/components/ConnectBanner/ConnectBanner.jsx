import React from 'react';
import { Link } from 'react-router-dom';
import useConnectBanner from './useConnectBanner';
import styles from './ConnectBanner.module.scss';

// Notice 2 (design 6.13): for 7 days after a connect, LIFF pages say which account this LINE is
// connected to, with a way to undo it. Rendered only once the page has a LINE session. Undo from
// here sends no undo id: the server undoes the newest open record for the verified LINE id (R-13).
// With `offerConnect`, someone using LINE only sees how to connect an account instead.
export default function ConnectBanner({ offerConnect = false }) {
  const { offer, isLineOnly } = useConnectBanner();
  if (offer) {
    return (
      <aside className={styles.Banner} role="status" data-testid="liff-connect-banner">
        <span>LINE นี้เชื่อมต่อกับ {offer.maskedAccount || 'บัญชี NetZero'}</span>
        <Link to="/liff/undo" className={styles.Action}>ไม่ใช่คุณ? ยกเลิก</Link>
      </aside>
    );
  }
  if (!offerConnect || !isLineOnly) return null;
  return (
    <aside className={styles.Banner}>
      <span>มีบัญชี NetZero หรือ ASEMLLLHUB อยู่แล้ว?</span>
      <Link to="/liff/link?next=/liff/reservations" className={styles.Action}>เชื่อมต่อ</Link>
    </aside>
  );
}
