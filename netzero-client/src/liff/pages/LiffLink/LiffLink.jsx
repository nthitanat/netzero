import React from 'react';
import ConnectBanner from '../../components/ConnectBanner/ConnectBanner';
import LiffButton from '../../components/LiffButton/LiffButton';
import LiffField from '../../components/LiffField/LiffField';
import LiffMessage from '../../components/LiffMessage/LiffMessage';
import LiffScreen from '../../components/LiffScreen/LiffScreen';
import { LINKED_ALREADY } from '../../liffMessages';
import ConnectSteps from './ConnectSteps';
import useLiffLink from './useLiffLink';
import styles from './LiffLink.module.scss';

// #/liff/link (design 6.4, 7.4): connect an existing NetZero or ASEM account to this LINE. It has
// no Unlink control: unlinking needs the password on the website (7.5).
export default function LiffLink() {
  const { next, moves, form, state, handleChange, handleSignIn, handleAsem, handleStartOver, handleBack } = useLiffLink();

  if (state.phase === 'confirm') return <ConnectSteps pair={state.pair} moves={moves} next={next} onCancel={handleStartOver} />;
  if (moves.phase === 'connected') {
    return (
      <div className={styles.Shell}>
        <ConnectBanner />
        <LiffMessage testId="liff-link" message={{ title: LINKED_ALREADY(moves.connectedTo),
          text: 'หากต้องการใช้บัญชีอื่น กรุณายกเลิกการเชื่อมต่อนี้ในเว็บไซต์ NetZero ก่อน' }} />
      </div>
    );
  }
  const busy = Boolean(state.busy);
  return (
    <LiffScreen title="เชื่อมต่อบัญชี" lead="เข้าสู่ระบบบัญชี NetZero ที่ต้องการใช้กับ LINE นี้" testId="liff-link">
      {state.message && <p role="alert" className={styles.Alert}>{state.message}</p>}
      {!state.locked && (
        <>
          <form onSubmit={handleSignIn}>
            <fieldset disabled={busy} className={styles.Fields}>
              <LiffField id="liff-link-email" label="อีเมล" type="email" autoComplete="email" required
                value={form.email} onChange={handleChange('email')} />
              <LiffField id="liff-link-password" label="รหัสผ่าน" type="password" autoComplete="current-password" required
                value={form.password} onChange={handleChange('password')} />
              <div className={styles.Submit}><LiffButton type="submit">เข้าสู่ระบบ</LiffButton></div>
            </fieldset>
          </form>
          {handleAsem && (
            <>
              <p className={styles.Or}>หรือ</p>
              <LiffButton variant="outline" onClick={handleAsem} disabled={busy}>เข้าสู่ระบบด้วย ASEMLLLHUB</LiffButton>
            </>
          )}
        </>
      )}
      {moves.needsAccount && <div className={styles.Back}><LiffButton variant="text" onClick={handleBack} disabled={busy}>ย้อนกลับ</LiffButton></div>}
    </LiffScreen>
  );
}
