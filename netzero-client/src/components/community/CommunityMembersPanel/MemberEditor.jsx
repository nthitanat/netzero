import React, { useState } from "react";
import styles from "./CommunityMembersPanel.module.scss";
import { buildMemberUpdate, toMemberForm } from "../../../utils/communityForms";

const IMAGE_TYPES = "image/jpeg,image/png,image/gif,image/webp";

/** Add/remove rows of { th, en } (expertise, research projects, collaborations). */
function PairRows({ legend, itemLabel, addLabel, rows, max, disabled, onChange }) {
    const setRow = (index, language, value) =>
        onChange(rows.map((item, position) => (position === index ? { ...item, [language]: value } : item)));
    return (
        <fieldset className={styles.Expertise} disabled={disabled}>
            <legend>{legend}</legend>
            {rows.map((item, index) => (
                <div key={index} className={styles.ExpertiseRow}>
                    <input aria-label={`${itemLabel} ${index + 1} (ไทย)`} value={item.th} maxLength={255} onChange={(event) => setRow(index, "th", event.target.value)} />
                    <input aria-label={`${itemLabel} ${index + 1} (อังกฤษ)`} value={item.en} maxLength={255} onChange={(event) => setRow(index, "en", event.target.value)} />
                    <button type="button" aria-label={`ลบ${itemLabel} ${index + 1}`} onClick={() => onChange(rows.filter((_, position) => position !== index))}>
                        ลบ
                    </button>
                </div>
            ))}
            {(!max || rows.length < max) && (
                <button type="button" onClick={() => onChange([...rows, { th: "", en: "" }])}>{addLabel}</button>
            )}
        </fieldset>
    );
}

/**
 * Edits one member: role, leader, public profile, CU details, Glocal display, photo and the linked account.
 * The profile fields are saved together with "บันทึก"; photo and account changes act at once.
 * Null values from the server (unset names, titles, occupation) are shown as empty fields.
 *
 * Props:
 * - member (ManagedMember, required)
 * - pending (boolean): a change is being saved; disables the form
 * - onSave (function, required): (memberId, updates) => Promise<boolean>; resolves true on success
 * - onCancel (function, required)
 * - onUploadPhoto (function, required): (memberId, file) => Promise<boolean>
 * - onRemovePhoto (function, required): (memberId) => Promise<boolean>
 * - onLinkAccount (function, required): (memberId, email) => Promise<boolean>
 * - onUnlinkAccount (function, required): (member) => Promise<boolean>; the caller confirms
 */
export default function MemberEditor({ member, pending = false, onSave, onCancel, onUploadPhoto, onRemovePhoto, onLinkAccount, onUnlinkAccount }) {
    const [form, setForm] = useState(() => toMemberForm(member));
    const [formError, setFormError] = useState(null);
    const [linkEmail, setLinkEmail] = useState("");
    const setField = (field, value) => setForm((previous) => ({ ...previous, [field]: value }));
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

    const handlePhoto = async (event) => {
        const input = event.target;
        const [file] = input.files;
        if (!file) return;
        await onUploadPhoto(member.memberId, file);
        input.value = "";
    };

    const handleLink = async () => {
        if (!linkEmail.trim()) return;
        if (await onLinkAccount(member.memberId, linkEmail.trim())) setLinkEmail("");
    };

    const pair = (id, label, thField, enField) => (
        <>
            <label htmlFor={`${prefix}-${id}-th`}>{label} (ไทย)</label>
            <input id={`${prefix}-${id}-th`} value={form[thField]} maxLength={255} onChange={(event) => setField(thField, event.target.value)} disabled={pending} />
            <label htmlFor={`${prefix}-${id}-en`}>{label} (อังกฤษ)</label>
            <input id={`${prefix}-${id}-en`} value={form[enField]} maxLength={255} onChange={(event) => setField(enField, event.target.value)} disabled={pending} />
        </>
    );

    return (
        <form className={styles.Editor} onSubmit={handleSubmit}>
            <div className={styles.EditorGrid}>
                <label htmlFor={`${prefix}-role`}>บทบาท</label>
                <select id={`${prefix}-role`} value={form.role} onChange={(event) => setField("role", event.target.value)} disabled={pending}>
                    <option value="member">สมาชิก</option>
                    <option value="head" disabled={!member.hasAccount}>หัวหน้าชุมชน</option>
                </select>

                {pair("name", "ชื่อที่แสดง", "displayNameTh", "displayNameEn")}
                {pair("title", "บทบาทในชุมชน", "titleTh", "titleEn")}
                {pair("occupation", "อาชีพ (Occupation)", "occupationTh", "occupationEn")}

                <label htmlFor={`${prefix}-order`}>ลำดับการแสดง</label>
                <input id={`${prefix}-order`} type="number" min="0" value={form.displayOrder} onChange={(event) => setField("displayOrder", event.target.value)} disabled={pending} />
            </div>

            <label className={styles.Checkbox}>
                <input type="checkbox" checked={form.isLeader} onChange={(event) => setField("isLeader", event.target.checked)} disabled={pending} />
                เป็นผู้นำชุมชน (Leader) — แสดงเป็นการ์ดผู้นำบน Glocal
            </label>

            <fieldset className={styles.Section} disabled={pending}>
                <legend>รูปภาพ (Photo)</legend>
                <div className={styles.SectionRow}>
                    <label htmlFor={`${prefix}-photo`}>{member.photo ? "เปลี่ยนรูป" : "อัปโหลดรูป"}</label>
                    <input id={`${prefix}-photo`} type="file" accept={IMAGE_TYPES} onChange={handlePhoto} />
                    {member.photo && (
                        <button type="button" onClick={() => onRemovePhoto(member.memberId)}>ลบรูป</button>
                    )}
                </div>
            </fieldset>

            <fieldset className={styles.Section} disabled={pending}>
                <legend>บัญชี NetZero (Account)</legend>
                {member.hasAccount ? (
                    <div className={styles.SectionRow}>
                        <span>เชื่อมกับบัญชี NetZero แล้ว</span>
                        <button type="button" className={styles.Danger} onClick={() => onUnlinkAccount(member)}>ยกเลิกการเชื่อมบัญชี</button>
                    </div>
                ) : (
                    <div className={styles.SectionRow}>
                        <label htmlFor={`${prefix}-link-email`}>อีเมลบัญชีที่จะเชื่อม</label>
                        <input
                            id={`${prefix}-link-email`}
                            type="email"
                            value={linkEmail}
                            onChange={(event) => setLinkEmail(event.target.value)}
                            onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                    event.preventDefault();
                                    handleLink();
                                }
                            }}
                        />
                        <button type="button" onClick={handleLink} disabled={!linkEmail.trim()}>เชื่อมบัญชี</button>
                    </div>
                )}
            </fieldset>

            <PairRows
                legend="ความเชี่ยวชาญ (สูงสุด 10 รายการ)"
                itemLabel="ความเชี่ยวชาญ"
                addLabel="เพิ่มความเชี่ยวชาญ"
                rows={form.expertise}
                max={10}
                disabled={pending}
                onChange={(rows) => setField("expertise", rows)}
            />

            <label className={styles.Checkbox}>
                <input type="checkbox" checked={form.cuAlumni} onChange={(event) => setField("cuAlumni", event.target.checked)} disabled={pending} />
                ศิษย์เก่าจุฬาลงกรณ์มหาวิทยาลัย (CU alumni)
            </label>
            {form.cuAlumni && (
                <>
                    <div className={styles.EditorGrid}>
                        {pair("advisor", "อาจารย์ที่ปรึกษา", "advisorTh", "advisorEn")}
                        {pair("faculty", "คณะ", "facultyTh", "facultyEn")}
                        {pair("major", "สาขาวิชา", "majorTh", "majorEn")}
                        <label htmlFor={`${prefix}-graduation-year`}>ปีที่สำเร็จการศึกษา</label>
                        <input id={`${prefix}-graduation-year`} inputMode="numeric" maxLength={4} value={form.graduationYear} onChange={(event) => setField("graduationYear", event.target.value)} disabled={pending} />
                    </div>
                    <fieldset disabled={pending} className={styles.Section}>
                        <legend>งานกับจุฬาฯ (CU details)</legend>
                        <PairRows
                            legend="โครงการวิจัย (Research projects)"
                            itemLabel="โครงการวิจัย"
                            addLabel="เพิ่มโครงการวิจัย"
                            rows={form.researchProjects}
                            disabled={pending}
                            onChange={(rows) => setField("researchProjects", rows)}
                        />
                        <PairRows
                            legend="ความร่วมมือ (Collaborations)"
                            itemLabel="ความร่วมมือ"
                            addLabel="เพิ่มความร่วมมือ"
                            rows={form.collaborations}
                            disabled={pending}
                            onChange={(rows) => setField("collaborations", rows)}
                        />
                    </fieldset>
                </>
            )}

            <label className={styles.Checkbox}>
                <input type="checkbox" checked={form.showOnGlocal} onChange={(event) => setField("showOnGlocal", event.target.checked)} disabled={pending} />
                แสดงบน Glocal
            </label>
            {turningOn && (
                <label className={styles.Checkbox}>
                    <input type="checkbox" checked={form.memberAgreed} onChange={(event) => setField("memberAgreed", event.target.checked)} disabled={pending} />
                    สมาชิกยินยอมให้แสดงข้อมูลบน Glocal แล้ว (The member agreed to be shown)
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
