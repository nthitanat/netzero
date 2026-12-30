import React from 'react';
import LiffButton from '../../components/LiffButton/LiffButton';
import LiffMessage from '../../components/LiffMessage/LiffMessage';
import useBackToLine from '../../useBackToLine';
import { DELIVERY, formatPrice } from './reserveRules';
import styles from './LiffReserve.module.scss';

export default function ReserveDone({ done, product, option }) {
  const backToLine = useBackToLine();
  return (
    <LiffMessage tone="success" role="status" testId="liff-reserved" message={{ title: 'จองแล้ว', text: 'รอผู้ขายยืนยันการจอง' }}
      actions={(
        <>
          {backToLine && <LiffButton onClick={backToLine}>กลับไปที่ LINE</LiffButton>}
          <LiffButton variant={backToLine ? 'text' : 'primary'} to="/liff/reservations">ดูการจองของฉัน</LiffButton>
        </>
      )}>
      <dl className={`${styles.Details} ${styles.DoneDetails}`}>
        <div><dt>เลขที่จอง</dt><dd>#{done.id}</dd></div>
        <div><dt>สินค้า</dt><dd>{`${product.title} × ${done.quantity}`}</dd></div>
        <div><dt>วิธีรับ</dt><dd>{DELIVERY[option]}</dd></div>
        <div><dt>รวม</dt><dd><strong>{formatPrice(product.price * done.quantity)}</strong></dd></div>
      </dl>
    </LiffMessage>
  );
}
