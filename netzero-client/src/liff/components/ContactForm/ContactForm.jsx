import React from 'react';
import LiffScreen from '../LiffScreen/LiffScreen';
import LiffButton from '../LiffButton/LiffButton';
import LiffField from '../LiffField/LiffField';
import { ADDRESS_MAX, PHONE_MAX } from '../../contactFields';
import { SELLERS_SEE } from '../../liffMessages';
import useContactForm from './useContactForm';
import styles from './ContactForm.module.scss';

const FORM = 'liff-contact-form';

// Address, phone number and LINE ID, all optional. `secondary` is { label, onClick }: skip or go back.
export default function ContactForm({ title, lead, initial, saveLabel, onSave, secondary, busy = false, message }) {
  const { contact, problem, handleChange, handleSubmit } = useContactForm({ initial, busy, onSave });
  const alert = problem || message;
  return (
    <LiffScreen title={title} lead={lead} testId="liff-contact" footer={(
      <>
        {alert && <p role="alert" className={styles.Alert}>{alert}</p>}
        <LiffButton type="submit" form={FORM} disabled={busy}>{saveLabel}</LiffButton>
        {secondary && <LiffButton variant="text" onClick={secondary.onClick} disabled={busy}>{secondary.label}</LiffButton>}
      </>
    )}>
      <form id={FORM} onSubmit={handleSubmit}>
        <fieldset disabled={busy} className={styles.Fields}>
          <LiffField id="liff-contact-address" label="ที่อยู่จัดส่ง" optional as="textarea" rows={3} maxLength={ADDRESS_MAX}
            autoComplete="street-address" placeholder="บ้านเลขที่ ถนน ตำบล อำเภอ จังหวัด รหัสไปรษณีย์"
            value={contact.address} onChange={handleChange('address')} />
          <LiffField id="liff-contact-phone" label="เบอร์โทรศัพท์" optional type="tel" autoComplete="tel" maxLength={PHONE_MAX}
            value={contact.phoneNumber} onChange={handleChange('phoneNumber')} />
          <LiffField id="liff-contact-line-id" label="LINE ID" optional type="text" autoCapitalize="none" autoCorrect="off"
            spellCheck="false" hint="ดูได้ที่ LINE › ตั้งค่า › โปรไฟล์ ไม่ใช่ชื่อที่แสดง"
            value={contact.contactLineId} onChange={handleChange('contactLineId')} />
        </fieldset>
      </form>
      <p className={styles.Note}>{SELLERS_SEE}</p>
    </LiffScreen>
  );
}
