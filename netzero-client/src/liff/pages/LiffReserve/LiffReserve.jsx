import React from 'react';
import { useSearchParams } from 'react-router-dom';
import LiffLoading from '../../components/LiffLoading/LiffLoading';
import LiffMessage from '../../components/LiffMessage/LiffMessage';
import SignInGate from '../../components/SignInGate/SignInGate';
import ReserveForm from './ReserveForm';
import useOrderTicket from './useOrderTicket';

// #/liff/reserve?ticket= (design 6.10, 7.4). The order ticket is checked before LINE sign-in.
export default function LiffReserve() {
  const [params] = useSearchParams();
  const ticketId = params.get('ticket') || '';
  const check = useOrderTicket(ticketId);

  if (check.phase === 'checking') return <LiffLoading>กำลังเปิดแบบจอง…</LiffLoading>;
  if (check.phase === 'refused') return <LiffMessage testId="liff-refused" message={check.message} />;
  return <SignInGate><ReserveForm ticketId={ticketId} ticket={check.ticket} /></SignInGate>;
}
