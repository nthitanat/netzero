import React from 'react';
import AccountChoice from '../AccountChoice/AccountChoice';
import ConnectBanner from '../ConnectBanner/ConnectBanner';
import ContactForm from '../ContactForm/ContactForm';
import LiffLoading from '../LiffLoading/LiffLoading';
import LiffMessage from '../LiffMessage/LiffMessage';
import useSignInGate from './useSignInGate';
import styles from './SignInGate.module.scss';

// Signs in with LINE, lets someone new choose an account, and renders `children` once there is a
// session, under the connect banner (6.13).
export default function SignInGate({ children, offerConnect }) {
  const { state, handleCreate, handleNetZero, handleAsem, handleSaveDetails, handleSkip } = useSignInGate();
  if (state.phase === 'loading') return <LiffLoading>กำลังเข้าสู่ระบบด้วย LINE…</LiffLoading>;
  if (state.phase === 'error') return <LiffMessage tone="error" role="alert" testId="liff-error" message={state.message} />;
  if (state.phase === 'needs-account') {
    return <AccountChoice onCreate={handleCreate} onNetZero={handleNetZero} onAsem={handleAsem}
      busy={state.busy} message={state.message} />;
  }
  if (state.phase === 'details') {
    return <ContactForm title="ข้อมูลสำหรับการจอง" lead="กรอกครั้งเดียว ใช้ได้ทุกครั้งที่จอง" saveLabel="ดำเนินการต่อ"
      onSave={handleSaveDetails} busy={state.busy} message={state.message}
      secondary={state.canSkip ? { label: 'ข้ามไปก่อน', onClick: handleSkip } : undefined} />;
  }
  return <div className={styles.Shell}><ConnectBanner offerConnect={offerConnect} />{children}</div>;
}
