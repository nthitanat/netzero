import React, { useState } from "react";
import styles from "./CommunityMembersPanel.module.scss";
import { buildMemberUpdate, toMemberForm } from "../../../utils/communityForms";

/**
 * Edits one member's role, public profile and Glocal display.
 *
 * Props:
 * - member (ManagedMember, required)
 * - pending (boolean): a change is being saved; disables the form
 * - onSave (function, required): (memberId, updates) => Promise<boolean>; resolves true on success
 * - onCancel (function, required)
 */
export default function MemberEditor({ member, pending = false, onSave, onCancel }) {
    const [form, setForm] = useState(() => toMemberForm(member));
    const [formError, setFormError] = useState(null);
    const setField = (field, value) => setForm((previous) => ({ ...previous, [field]: value }));
    const setExpertise = (index, language, value) => setForm((previous) => ({
        ...previous,
        expertise: previous.expertise.map((item, position) => (position === index ? { ...item, [language]: value } : item))
    }));
    const prefix = `member-${member.memberId}`;
    const turningOn = form.showOnGlocal && !member.showOnGlocal;

    const handleSubmit = async (event) => {
        event.preventDefault();
        let updates;
        try {
            updates = buildMemberUpdate(form, member);
        } catch (validation) {
            setFormError(validation.message);
            return;
        }
        setFormError(null);
        if (Object.keys(updates).length === 0) {
            onCancel();
            return;
        }
        if (await onSave(member.memberId, updates)) onCancel();
    };

    return (
        <form className={styles.Editor} onSubmit={handleSubmit}>
            <div className={styles.EditorGrid}>
                <label htmlFor={`${prefix}-role`}>บทบาท</label>
                <select id={`${prefix}-role`} value={form.role} onChange={(event) => setField("role", event.target.value)} disabled={pending}>
                    <option value="member">สมาชิก</option>
                    <option value="head">หัวหน้าชุมชน</option>
                </select>

                <label htmlFor={`${prefix}-name-th`}>ชื่อที่แสดง (ไทย)</label>
                <input id={`${prefix}-name-th`} value={form.displayNameTh} maxLength={255} onChange={(event) => setField("displayNameTh", event.target.value)} disabled={pending} />
                <label htmlFor={`${prefix}-name-en`}>ชื่อที่แสดง (อังกฤษ)</label>
                <input id={`${prefix}-name-en`} value={form.displayNameEn} maxLength={255} onChange={(event) => setField("displayNameEn", event.target.value)} disabled={pending} />

                <label htmlFor={`${prefix}-title-th`}>บทบาทในชุมชน (ไทย)</label>
                <input id={`${prefix}-title-th`} value={form.titleTh} maxLength={255} onChange={(event) => setField("titleTh", event.target.value)} disabled={pending} />
                <label htmlFor={`${prefix}-title-en`}>บทบาทในชุมชน (อังกฤษ)</label>
                <input id={`${prefix}-title-en`} value={form.titleEn} maxLength={255} onChange={(event) => setField("titleEn", event.target.value)} disabled={pending} />

                <label htmlFor={`${prefix}-photo`}>รูปภาพ (ไฟล์ใน images/ ของ Glocal)</label>
                <input id={`${prefix}-photo`} value={form.photoUrl} placeholder="images/communities/..." onChange={(event) => setField("photoUrl", event.target.value)} disabled={pending} />

                <label htmlFor={`${prefix}-order`}>ลำดับการแสดง</label>
                <input id={`${prefix}-order`} type="number" min="0" value={form.displayOrder} onChange={(event) => setField("displayOrder", event.target.value)} disabled={pending} />
            </div>

            <fieldset className={styles.Expertise} disabled={pending}>
                <legend>ความเชี่ยวชาญ (สูงสุด 10 รายการ)</legend>
                {form.expertise.map((item, index) => (
                    <div key={index} className={styles.ExpertiseRow}>
                        <input aria-label={`ความเชี่ยวชาญ ${index + 1} (ไทย)`} value={item.th} maxLength={255} onChange={(event) => setExpertise(index, "th", event.target.value)} />
                        <input aria-label={`ความเชี่ยวชาญ ${index + 1} (อังกฤษ)`} value={item.en} maxLength={255} onChange={(event) => setExpertise(index, "en", event.target.value)} />
                        <button type="button" onClick={() => setField("expertise", form.expertise.filter((_, position) => position !== index))}>
                            ลบ
                        </button>
                    </div>
                ))}
                {form.expertise.length < 10 && (
                    <button type="button" onClick={() => setField("expertise", [...form.expertise, { th: "", en: "" }])}>
                        เพิ่มความเชี่ยวชาญ
                    </button>
                )}
            </fieldset>

            <label className={styles.Checkbox}>
                <input type="checkbox" checked={form.showOnGlocal} onChange={(event) => setField("showOnGlocal", event.target.checked)} disabled={pending} />
                แสดงบน Glocal
            </label>
            {turningOn && (
                <label className={styles.Checkbox}>
                    <input type="checkbox" checked={form.memberAgreed} onChange={(event) => setField("memberAgreed", event.target.checked)} disabled={pending} />
                    สมาชิกยินยอมให้แสดงข้อมูลบน Glocal แล้ว
                </label>
            )}

            {formError && <p className={styles.Error} role="alert">{formError}</p>}
            <div className={styles.EditorActions}>
                <button type="button" onClick={onCancel} disabled={pending}>ยกเลิก</button>
                <button type="submit" className={styles.Primary} disabled={pending}>
                    {pending ? "กำลังบันทึก..." : "บันทึก"}
                </button>
            </div>
        </form>
    );
}
