import React, { useMemo, useState } from "react";
import styles from "./CommunityProfilePanel.module.scss";

const PAIR_FIELDS = [
    { key: "tagline", id: "tagline", label: "คำโปรย", maxLength: 255 },
    { key: "story", id: "story", label: "เรื่องราว", multiline: true },
    { key: "storyDetails", id: "story-details", label: "รายละเอียดเพิ่มเติม", multiline: true },
    { key: "schedule", id: "schedule", label: "กำหนดการ", maxLength: 255 }
];
const YEAR_PATTERN = /^[0-9]{4}$/;
const samePair = (left, right) => left.th === right.th && left.en === right.en;

/** Thai and English inputs for one bilingual value, as rows of a two-column grid. */
export function PairFields({ idPrefix, label, value, onChange, multiline = false, maxLength, disabled = false }) {
    const Control = multiline ? "textarea" : "input";
    const extra = multiline ? { rows: 4 } : { maxLength };
    return (
        <>
            <label htmlFor={`${idPrefix}-th`}>{label} (ไทย)</label>
            <Control id={`${idPrefix}-th`} value={value.th} disabled={disabled} onChange={(event) => onChange({ ...value, th: event.target.value })} {...extra} />
            <label htmlFor={`${idPrefix}-en`}>{label} (อังกฤษ)</label>
            <Control id={`${idPrefix}-en`} value={value.en} disabled={disabled} onChange={(event) => onChange({ ...value, en: event.target.value })} {...extra} />
        </>
    );
}

const toBaseline = (profile) => ({
    tagline: profile.tagline, story: profile.story, storyDetails: profile.storyDetails, schedule: profile.schedule,
    establishedYear: profile.establishedYear === null ? "" : String(profile.establishedYear),
    registrationOpen: profile.registrationOpen
});

/** @throws {Error} with a Thai message for an invalid year. @returns {object} the API fields for the edited keys only */
function buildUpdates(edits) {
    const updates = {};
    Object.entries(edits).forEach(([key, value]) => {
        if (key === "registrationOpen") {
            updates[key] = value;
        } else if (key === "establishedYear") {
            const year = value.trim();
            if (year && !YEAR_PATTERN.test(year)) throw new Error("ปีที่ก่อตั้งต้องเป็นตัวเลข 4 หลัก");
            updates[key] = year ? Number(year) : null;
        } else {
            const pair = { th: value.th.trim(), en: value.en.trim() };
            updates[key] = pair.th || pair.en ? pair : null;
        }
    });
    return updates;
}

/**
 * The text of the Glocal page. The form shows the saved profile with the user's edits on top. After a version conflict the
 * saved profile is the latest one, so untouched fields show what the other editor saved while edited fields keep the user's text;
 * "ใช้ข้อมูลล่าสุด" discards the edits and saving writes only the edited fields over the latest version.
 *
 * Props:
 * - profile (object, required): the editor data's profile
 * - pending (boolean): a change is being saved
 * - conflict (boolean): the last save lost to a newer version
 * - onSave (function, required): (fields) => Promise<boolean>; resolves true when saved
 */
export default function ProfileForm({ profile, pending = false, conflict = false, onSave }) {
    const baseline = useMemo(() => toBaseline(profile), [profile]);
    const [edits, setEdits] = useState({});
    const [formError, setFormError] = useState(null);
    const dirty = Object.keys(edits).length > 0;
    const value = (key) => (key in edits ? edits[key] : baseline[key]);

    const setField = (key, next) =>
        setEdits((previous) => {
            const rest = { ...previous };
            const same = typeof next === "object" ? samePair(next, baseline[key]) : next === baseline[key];
            if (same) delete rest[key];
            else rest[key] = next;
            return rest;
        });

    const handleSubmit = async (event) => {
        event.preventDefault();
        let updates;
        try {
            updates = buildUpdates(edits);
        } catch (validation) {
            setFormError(validation.message);
            return;
        }
        setFormError(null);
        if (await onSave(updates)) setEdits({});
    };

    return (
        <form className={styles.Form} onSubmit={handleSubmit} aria-label="ข้อมูลหน้าชุมชน">
            <div className={styles.Grid}>
                {PAIR_FIELDS.map((field) => (
                    <PairFields
                        key={field.key}
                        idPrefix={`profile-${field.id}`}
                        label={field.label}
                        value={value(field.key)}
                        multiline={field.multiline}
                        maxLength={field.maxLength}
                        disabled={pending}
                        onChange={(next) => setField(field.key, next)}
                    />
                ))}
                <label htmlFor="profile-year">ปีที่ก่อตั้ง</label>
                <input id="profile-year" inputMode="numeric" value={value("establishedYear")} onChange={(event) => setField("establishedYear", event.target.value)} disabled={pending} />
            </div>
            <label className={styles.Checkbox}>
                <input type="checkbox" checked={value("registrationOpen")} onChange={(event) => setField("registrationOpen", event.target.checked)} disabled={pending} />
                เปิดรับสมัคร
            </label>
            {formError && <p className={styles.Error} role="alert">{formError}</p>}
            {conflict && dirty && (
                <p className={styles.Muted}>ข้อความที่คุณแก้ไขยังอยู่ในแบบฟอร์ม กด "บันทึก" เพื่อบันทึกทับข้อมูลล่าสุด หรือ "ใช้ข้อมูลล่าสุด" เพื่อทิ้งการแก้ไขของคุณ</p>
            )}
            <div className={styles.FormActions}>
                {dirty && (
                    <button type="button" onClick={() => { setEdits({}); setFormError(null); }} disabled={pending}>ใช้ข้อมูลล่าสุด</button>
                )}
                <button type="submit" className={styles.Primary} disabled={pending || !dirty}>บันทึก</button>
            </div>
        </form>
    );
}
