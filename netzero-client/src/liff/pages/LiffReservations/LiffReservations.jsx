import React from 'react';
import ConfirmSheet from '../../components/ConfirmSheet/ConfirmSheet';
import LiffButton from '../../components/LiffButton/LiffButton';
import LiffLoading from '../../components/LiffLoading/LiffLoading';
import LiffMessage from '../../components/LiffMessage/LiffMessage';
import LiffScreen from '../../components/LiffScreen/LiffScreen';
import SignInGate from '../../components/SignInGate/SignInGate';
import useLiffReservations from './useLiffReservations';
import styles from './LiffReservations.module.scss';

// #/liff/reservations: the person's own reservations, with cancel on pending ones (7.4).
const STATUS_TEXT = { pending: 'รอยืนยัน', confirmed: 'ยืนยันแล้ว', cancelled: 'ยกเลิกแล้ว' };

export default function LiffReservations() {
  return <SignInGate offerConnect><ReservationList /></SignInGate>;
}

function deliveryText(row) {
  if (row.option_of_delivery === 'event') return row.event?.title ? `รับที่ ${row.event.title}` : 'รับที่กิจกรรม';
  return row.option_of_delivery === 'pickup' ? 'รับที่ร้าน' : 'จัดส่ง';
}

function ReservationList() {
  const { list, action, handleAsk, handleKeep, handleCancel, handleReload } = useLiffReservations();

  if (list.phase === 'loading') return <LiffLoading>กำลังโหลดการจองของคุณ…</LiffLoading>;
  if (list.phase === 'error') return <LiffMessage tone="error" role="alert" testId="liff-error" message={list.message} />;
  if (list.rows.length === 0) {
    return <LiffMessage testId="liff-reservations" message={{ title: 'ยังไม่มีการจอง', text: 'ถามหาสินค้าในแชตแล้วกด “จอง” ได้เลย' }} />;
  }
  return (
    // A failure shows in the bottom bar, which is in sight from any row.
    <LiffScreen title="การจองของฉัน" testId="liff-reservations" footer={action.message && (
      <>
        <p role="alert" className={styles.Alert}>{action.message}</p>
        {action.canReload && <LiffButton variant="outline" onClick={handleReload}>โหลดใหม่</LiffButton>}
      </>
    )}>
      <p role="status" className={styles.Announcement}>{action.isCancelled ? 'ยกเลิกการจองแล้ว' : ''}</p>
      <ul className={styles.List}>
        {list.rows.map(row => (
          <li key={row.reservation_id} className={styles.Item} data-testid={`reservation-${row.reservation_id}`}>
            <div className={styles.Text}>
              <strong>{row.product?.title}</strong>
              <p>{`#${row.reservation_id} · ${row.quantity} ชิ้น · ${deliveryText(row)}`}</p>
            </div>
            <div className={styles.Side}>
              <span className={`${styles.Status} ${styles[row.status] || ''}`}>{STATUS_TEXT[row.status] || row.status}</span>
              {row.status === 'pending' && (
                <button type="button" className={styles.Cancel} onClick={() => handleAsk(row)}
                  aria-label={`ยกเลิกการจอง #${row.reservation_id}`}>ยกเลิก</button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {action.asking && <ConfirmSheet title="ยกเลิกการจองนี้?" text={`${action.asking.product?.title} · ${action.asking.quantity} ชิ้น`}
        confirmLabel="ยกเลิกการจอง" keepLabel="เก็บไว้" onConfirm={handleCancel} onClose={handleKeep} busy={action.busy} />}
    </LiffScreen>
  );
}
