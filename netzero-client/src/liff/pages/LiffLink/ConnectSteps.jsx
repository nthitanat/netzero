import React from 'react';
import LiffButton from '../../components/LiffButton/LiffButton';
import LiffMessage from '../../components/LiffMessage/LiffMessage';
import LiffScreen from '../../components/LiffScreen/LiffScreen';
import { MAY_MOVE, NOTHING_MOVES, SELLERS_SEE_AFTER_CONNECT } from '../../liffMessages';
import useConnectSteps from './useConnectSteps';
import styles from './LiffLink.module.scss';

const nameOf = user => [user?.firstName, user?.lastName].filter(Boolean).join(' ');

function MovesList({ moves }) {
  if (moves.phase === 'loading') return <p className={styles.Muted} role="status">กำลังตรวจสอบการจองของ LINE นี้…</p>;
  if (moves.phase === 'unknown') return <p className={styles.Muted}>{MAY_MOVE}</p>;
  if (moves.orders.length === 0) return <p className={styles.Muted}>{NOTHING_MOVES}</p>;
  return (
    <>
      <h2 className={styles.Heading}>การจองที่จะย้ายไปบัญชีนี้</h2>
      <ul className={styles.Orders} data-testid="liff-moving-orders">
        {moves.orders.map(order => (
          <li key={order.reservation_id}>
            <strong>{order.product?.title}</strong>
            <p className={styles.Muted}>{`#${order.reservation_id} · ${order.quantity} ชิ้น`}</p>
          </li>
        ))}
      </ul>
    </>
  );
}

// Shared by the password form and the ASEM return.
export default function ConnectSteps({ pair, moves, next, onCancel }) {
  const { state, handleCancel, handleConfirm } = useConnectSteps({ pair, onCancel });
  const name = nameOf(pair.user);
  const email = pair.user?.email;

  if (state.phase === 'linked') {
    return (
      <LiffMessage tone="success" testId="liff-linked"
        message={{ title: 'เชื่อมต่อแล้ว', text: `LINE นี้เชื่อมต่อกับ ${name || email || 'บัญชี NetZero ของคุณ'} ยกเลิกได้ภายใน 7\u00a0วัน` }}
        actions={(
          <>
            {next ? <LiffButton to={next} replace>ดำเนินการต่อ</LiffButton>
              : <LiffButton to="/liff/reservations" replace>ดูการจองของฉัน</LiffButton>}
            <LiffButton variant="text" to="/liff/undo">ไม่ใช่คุณ? ยกเลิกการเชื่อมต่อ</LiffButton>
          </>
        )} />
    );
  }
  if (state.phase === 'failed') {
    return <LiffMessage tone="error" role="alert" testId="liff-connect-failed" message={state.message}
      actions={state.again ? <LiffButton onClick={onCancel}>เริ่มใหม่</LiffButton> : undefined} />;
  }
  const connecting = state.phase === 'connecting';
  return (
    <LiffScreen title="เชื่อมต่อ LINE กับบัญชีนี้?" testId="liff-connect-confirm" footer={(
      <>
        <LiffButton onClick={handleConfirm} disabled={connecting || moves.phase === 'loading'}>เชื่อมต่อ</LiffButton>
        <LiffButton variant="text" onClick={handleCancel} disabled={connecting}>ไม่ใช่ตอนนี้</LiffButton>
      </>
    )}>
      <div className={styles.Account}>
        <strong>{name || email || 'บัญชี NetZero ของคุณ'}</strong>
        {name && email && <p className={styles.Muted}>{email}</p>}
      </div>
      <MovesList moves={moves} />
      <p className={styles.Note}>{SELLERS_SEE_AFTER_CONNECT}</p>
    </LiffScreen>
  );
}
