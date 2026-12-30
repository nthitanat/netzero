import React from 'react';
import { useSearchParams } from 'react-router-dom';
import LiffButton from '../../components/LiffButton/LiffButton';
import LiffLoading from '../../components/LiffLoading/LiffLoading';
import LiffMessage from '../../components/LiffMessage/LiffMessage';
import LiffScreen from '../../components/LiffScreen/LiffScreen';
import { isUndoId } from '../../liffPaths';
import { NOTHING_TO_UNDO, UNDO_INVALID_LINK } from '../../liffMessages';
import useLiffUndo from './useLiffUndo';
import styles from './LiffUndo.module.scss';

// #/liff/undo (design 6.13, ruling R-13). From the LINE notice it carries `?change=<undoId>`;
// from the banner it has no id, and the server undoes the newest open record for the verified
// LINE id.
export default function LiffUndo() {
  const [query] = useSearchParams();
  const change = query.get('change');
  if (change !== null && !isUndoId(change)) return <LiffMessage testId="liff-undo-invalid" message={UNDO_INVALID_LINK} />;
  return <UndoPage undoId={change || undefined} />;
}

function UndoPage({ undoId }) {
  const { info, state, handleUndo } = useLiffUndo(undoId);
  const account = info.status?.maskedAccount || 'บัญชี NetZero';

  if (info.phase === 'loading') return <LiffLoading>กำลังตรวจสอบการเชื่อมต่อ…</LiffLoading>;
  if (state.phase === 'done') {
    return <LiffMessage tone="success" testId="liff-undone"
      message={{ title: 'ยกเลิกการเชื่อมต่อแล้ว', text: `LINE นี้ไม่ได้เชื่อมต่อกับ ${account} แล้ว` }}
      actions={<LiffButton to="/liff/reservations" replace>ดูการจองของฉัน</LiffButton>} />;
  }
  if (state.phase === 'failed') return <LiffMessage tone="error" role="alert" testId="liff-undo-failed" message={state.message} />;
  if (!undoId && info.status && !info.status.undoOffer) return <LiffMessage testId="liff-undo-none" message={NOTHING_TO_UNDO} />;
  return (
    <LiffScreen title="ยกเลิกการเชื่อมต่อ?" lead={`LINE นี้เชื่อมต่อกับ ${account}`} testId="liff-undo"
      footer={<LiffButton variant="danger" onClick={handleUndo} disabled={state.phase === 'busy'}>ยกเลิกการเชื่อมต่อ</LiffButton>}>
      <ul className={styles.Effects}>
        <li>การจองที่ย้ายไปตอนเชื่อมต่อจะกลับมาที่ LINE ของคุณ</li>
        <li>การจองที่ทำหลังจากนั้นจะยังอยู่ในบัญชีเดิม</li>
      </ul>
    </LiffScreen>
  );
}
