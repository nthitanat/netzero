import React, { useState } from "react";
import styles from "./CommunityProfilePanel.module.scss";

/**
 * Admin-only publishing controls: status (draft or published), featured and sidebar order. The server decides
 * whether a page may be published (it needs a tagline, a story and a cover) and its message is shown by the panel.
 * The panel gives this form a `key` built from the saved values, so it restarts from the saved settings after a reload.
 *
 * Props:
 * - profile (object, required): { glocalStatus, isFeatured, glocalOrder }
 * - pending (boolean): a change is being saved
 * - onSave (function, required): ({ glocalStatus, isFeatured, glocalOrder }) => Promise<boolean>
 */
export default function GlocalSettings({ profile, pending = false, onSave }) {
    const [glocalStatus, setGlocalStatus] = useState(profile.glocalStatus);
    const [isFeatured, setIsFeatured] = useState(profile.isFeatured);
    const [order, setOrder] = useState(String(profile.glocalOrder));
    const [formError, setFormError] = useState(null);

    const handleSubmit = async (event) => {
        event.preventDefault();
        if (!/^[0-9]+$/.test(order.trim())) {
            setFormError("ลำดับต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป");
            return;
        }
        setFormError(null);
        await onSave({ glocalStatus, isFeatured, glocalOrder: Number(order.trim()) });
    };

    return (
        <form className={styles.Form} onSubmit={handleSubmit} aria-label="การตั้งค่า Glocal">
            <p className={styles.Muted}>
                สถานะปัจจุบัน: {profile.glocalStatus === "published" ? "เผยแพร่แล้ว (Published)" : "ฉบับร่าง (Draft)"}.
                การเผยแพร่ต้องมีคำโปรย เรื่องราว และรูปปก
            </p>
            <div className={styles.Grid}>
                <label htmlFor="glocal-status">สถานะบน Glocal</label>
                <select id="glocal-status" value={glocalStatus} onChange={(event) => setGlocalStatus(event.target.value)} disabled={pending}>
                    <option value="draft">ฉบับร่าง (Draft)</option>
                    <option value="published">เผยแพร่ (Published)</option>
                </select>
                <label htmlFor="glocal-order">ลำดับในแถบข้าง</label>
                <input id="glocal-order" type="number" min="0" value={order} onChange={(event) => setOrder(event.target.value)} disabled={pending} />
            </div>
            <label className={styles.Checkbox}>
                <input type="checkbox" checked={isFeatured} onChange={(event) => setIsFeatured(event.target.checked)} disabled={pending} />
                แนะนำ (Featured)
            </label>
            {formError && <p className={styles.Error} role="alert">{formError}</p>}
            <div className={styles.FormActions}>
                <button type="submit" className={styles.Primary} disabled={pending}>บันทึกการตั้งค่า Glocal</button>
            </div>
        </form>
    );
}
