import React from 'react';
import { useNavigate } from 'react-router-dom';
import LiffButton from '../../components/LiffButton/LiffButton';
import LiffLoading from '../../components/LiffLoading/LiffLoading';
import LiffMessage from '../../components/LiffMessage/LiffMessage';
import { liffPageUrl } from '../../liffBase';
import { useLiffDeps } from '../../liffDeps';
import { ASEM_OPEN_IN_BROWSER, ASEM_START_AGAIN } from '../../liffMessages';
import ConnectSteps from '../LiffLink/ConnectSteps';
import useWhatMoves from '../LiffLink/useWhatMoves';
import useLiffAsemComplete from './useLiffAsemComplete';

// #/auth/asem-complete inside LIFF (design 6.7, 7.4): ASEM returns here with the `liff-link`
// target, and the page shows the same confirm and connect steps as #/liff/link, without
// reloading. If ASEM cannot complete inside LINE, the accepted fallback is the phone's own browser.
export default function LiffAsemComplete() {
  const { sdk } = useLiffDeps();
  const navigate = useNavigate();
  const moves = useWhatMoves();
  const state = useLiffAsemComplete();

  const linkPage = state.next ? '/liff/link?next=' + encodeURIComponent(state.next) : '/liff/link';

  if (state.phase === 'completing') return <LiffLoading>กำลังเข้าสู่ระบบ ASEMLLLHUB…</LiffLoading>;
  if (state.phase === 'failed') {
    const isInLine = sdk.isInClient();
    return <LiffMessage tone="error" role="alert" testId="liff-asem-failed" message={isInLine ? ASEM_OPEN_IN_BROWSER : ASEM_START_AGAIN}
      actions={isInLine
        ? (
          <>
            <LiffButton onClick={() => sdk.openInBrowser(liffPageUrl('#' + linkPage))}>เปิดในเบราว์เซอร์</LiffButton>
            <LiffButton variant="text" to={linkPage} replace>เลือกวิธีอื่น</LiffButton>
          </>
        )
        : <LiffButton to={linkPage} replace>เริ่มใหม่</LiffButton>} />;
  }
  return <ConnectSteps pair={state.pair} moves={moves} next={state.next}
    onCancel={() => navigate(linkPage, { replace: true })} />;
}
