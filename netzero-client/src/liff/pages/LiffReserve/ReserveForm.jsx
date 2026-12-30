import React from 'react';
import GoogleIcon from '../../../components/common/GoogleIcon/GoogleIcon';
import ContactForm from '../../components/ContactForm/ContactForm';
import LiffButton from '../../components/LiffButton/LiffButton';
import LiffField from '../../components/LiffField/LiffField';
import LiffLoading from '../../components/LiffLoading/LiffLoading';
import LiffMessage from '../../components/LiffMessage/LiffMessage';
import LiffScreen from '../../components/LiffScreen/LiffScreen';
import { ONLY_MARKET, OUT_OF_STOCK, PRICE_ON_REQUEST, SELLERS_SEE } from '../../liffMessages';
import useBackToLine from '../../useBackToLine';
import ProductSummary from './ProductSummary';
import ReserveDone from './ReserveDone';
import { DELIVERY, formatPrice, productStock, today } from './reserveRules';
import useLiffReserve from './useLiffReserve';
import styles from './LiffReserve.module.scss';

const FORM = 'liff-reserve-form';
const MISSING = 'ยังไม่ได้ระบุ';

function blockedReason(product) {
  if (product.type !== 'market') return ONLY_MARKET;
  if (product.price_on_request === true) return PRICE_ON_REQUEST;
  return productStock(product) === 0 ? OUT_OF_STOCK : null;
}
const eventLabel = item => [item.event_title,
  item.event_date && new Date(item.event_date).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }),
  `เหลือ ${item.stock_quantity}`].filter(Boolean).join(' · ');

export default function ReserveForm({ ticketId, ticket }) {
  const reserve = useLiffReserve({ ticketId, ticket });
  const { load, form, result, details, max, quantity } = reserve;
  const backToLine = useBackToLine();

  if (load.phase === 'loading') return <LiffLoading>กำลังโหลดสินค้า…</LiffLoading>;
  if (load.phase === 'error') return <LiffMessage tone="error" role="alert" testId="liff-error" message={load.message} />;
  const { product, events, contact } = load;
  if (result.done) return <ReserveDone done={result.done} product={product} option={form.option} />;
  if (result.final) return <LiffMessage testId="liff-refused" message={result.final} />;
  if (details.isOpen) {
    return <ContactForm title="แก้ไขข้อมูลของคุณ" lead="ใช้กับการจองครั้งนี้และครั้งต่อไป" saveLabel="บันทึก"
      initial={{ ...contact, contactLineId: contact.contactLineId || '' }} onSave={reserve.handleSaveDetails}
      secondary={{ label: 'กลับ', onClick: reserve.handleCloseDetails }} busy={details.busy} message={details.message} />;
  }

  const blocked = blockedReason(product);
  if (blocked) {
    return (
      <LiffScreen testId="liff-reserve" footer={backToLine && <LiffButton onClick={backToLine}>กลับไปที่ LINE</LiffButton>}>
        <ProductSummary product={product} />
        <p role="alert" className={styles.Blocked}>{blocked}</p>
      </LiffScreen>
    );
  }

  const busy = Boolean(result.busy);
  const rows = [
    (form.option === 'delivery' || contact.address) && ['ที่อยู่', contact.address || MISSING],
    ['เบอร์โทร', contact.phoneNumber || MISSING],
    contact.contactLineId !== null && ['LINE ID', contact.contactLineId || MISSING]
  ].filter(Boolean);
  const footer = (
    <>
      {result.message && <p role="alert" className={styles.Alert}>{result.message}</p>}
      {result.checkList && <LiffButton variant="outline" to="/liff/reservations">ดูการจองของฉัน</LiffButton>}
      {result.reloadable && <LiffButton variant="outline" onClick={reserve.handleReload} disabled={busy}>โหลดข้อมูลสินค้าใหม่</LiffButton>}
      <div className={styles.Submit}>
        <p className={styles.Total}><span>รวม</span><strong>{quantity ? formatPrice(product.price * quantity) : '–'}</strong></p>
        <LiffButton type="submit" form={FORM} disabled={busy || Boolean(result.locked)}>จองสินค้า</LiffButton>
      </div>
    </>
  );

  return (
    <LiffScreen testId="liff-reserve" footer={footer}>
      <ProductSummary product={product} />
      <form id={FORM} noValidate onSubmit={event => { event.preventDefault(); reserve.handleReserve(); }}>
        <fieldset disabled={busy} className={styles.Fields}>
          <div className={styles.Row}>
            <label htmlFor="liff-quantity" className={styles.Heading}>จำนวน</label>
            <div className={styles.Stepper}>
              <button type="button" aria-label="ลดจำนวน" disabled={!(quantity > 1)} onClick={() => reserve.handleStep(-1)}>
                <span aria-hidden="true"><GoogleIcon iconType="remove" size="small" /></span>
              </button>
              <input id="liff-quantity" type="number" inputMode="numeric" min="1" max={max} value={form.quantity}
                onChange={event => reserve.handleQuantity(event.target.value)} />
              <button type="button" aria-label="เพิ่มจำนวน" disabled={quantity >= max} onClick={() => reserve.handleStep(1)}>
                <span aria-hidden="true"><GoogleIcon iconType="add" size="small" /></span>
              </button>
            </div>
          </div>

          <fieldset className={styles.Options}>
            <legend className={styles.Heading}>วิธีรับสินค้า</legend>
            {Object.entries(DELIVERY).map(([value, label]) => (
              <label key={value} className={styles.Option}>
                <input type="radio" name="liff-delivery" value={value} checked={form.option === value}
                  onChange={() => reserve.handleOption(value)} />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>

          {form.option === 'pickup' && <LiffField id="liff-pickup-date" label="วันที่มารับ" type="date" min={today()}
            value={form.pickupDate} onChange={reserve.handlePickupDate} />}
          {form.option === 'event' && (events.length === 0
            ? <p className={styles.Empty}>ตอนนี้ไม่มีกิจกรรมที่มีสินค้านี้</p>
            : (
              <LiffField id="liff-event" label="กิจกรรม" as="select" value={form.eventId} onChange={reserve.handleEvent}>
                <option value="">เลือกกิจกรรม</option>
                {events.map(item => <option key={item.event_id} value={String(item.event_id)}>{eventLabel(item)}</option>)}
              </LiffField>
            ))}

          <div className={styles.Row}>
            <h2 className={styles.Heading}>ข้อมูลของคุณ</h2>
            <button type="button" className={styles.Edit} onClick={reserve.handleOpenDetails}>แก้ไข</button>
          </div>
          <dl className={styles.Details}>
            {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
        </fieldset>
      </form>
      <p className={styles.Note}>{SELLERS_SEE}</p>
    </LiffScreen>
  );
}
