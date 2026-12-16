import React from "react";
import styles from "./GlocalListingEditor.module.scss";
import useGlocalListingEditor from "./useGlocalListingEditor";
import { GLOCAL_CATEGORIES } from "./glocalListingForm";

/**
 * Edits and publishes a saved product's Glocal listing (P5). Shown only to heads of the
 * product's community and admins; the server still decides, and its refusal is shown as it comes.
 * The Thai title, description and price stay on the product itself.
 *
 * Props:
 * - productId (number, required): a saved product
 */
export default function GlocalListingEditor({ productId }) {
    const { form, setField, status, error, saving, saved, save } = useGlocalListingEditor(productId);
    const disabled = status !== "ready" || saving;
    const prefix = `glocal-${productId}`;

    return (
        <section className={styles.Editor} aria-labelledby={`${prefix}-title`}>
            <h3 id={`${prefix}-title`}>ข้อมูลบน Glocal</h3>
            {status === "loading" && <p role="status">กำลังโหลด...</p>}
            {status === "failed" && <p className={styles.Error} role="alert">{error}</p>}

            {status !== "failed" && (
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        save();
                    }}
                >
                    <div className={styles.Toggles}>
                        <label>
                            <input type="checkbox" checked={form.isPublished} onChange={(event) => setField("isPublished", event.target.checked)} disabled={disabled} />
                            เผยแพร่บน Glocal
                        </label>
                        <label>
                            <input type="checkbox" checked={form.isPinned} onChange={(event) => setField("isPinned", event.target.checked)} disabled={disabled} />
                            ปักหมุดในแบนเนอร์โชว์รูม
                        </label>
                        <label>
                            <input type="checkbox" checked={form.priceOnRequest} onChange={(event) => setField("priceOnRequest", event.target.checked)} disabled={disabled} />
                            ไม่แสดงราคา (สอบถามราคา)
                        </label>
                    </div>

                    <div className={styles.Grid}>
                        <label htmlFor={`${prefix}-category`}>หมวดหมู่บน Glocal *</label>
                        <select id={`${prefix}-category`} value={form.category} onChange={(event) => setField("category", event.target.value)} disabled={disabled} required>
                            <option value="">เลือกหมวดหมู่</option>
                            {GLOCAL_CATEGORIES.map((category) => (
                                <option key={category.value} value={category.value}>{category.label}</option>
                            ))}
                        </select>

                        <label htmlFor={`${prefix}-title-en`}>ชื่อสินค้า (อังกฤษ)</label>
                        <input id={`${prefix}-title-en`} value={form.titleEn} maxLength={255} onChange={(event) => setField("titleEn", event.target.value)} disabled={disabled} />

                        <label htmlFor={`${prefix}-description-en`}>รายละเอียด (อังกฤษ)</label>
                        <textarea id={`${prefix}-description-en`} rows={3} value={form.descriptionEn} maxLength={5000} onChange={(event) => setField("descriptionEn", event.target.value)} disabled={disabled} />

                        <label htmlFor={`${prefix}-unit`}>หน่วย</label>
                        <input id={`${prefix}-unit`} value={form.unit} maxLength={100} placeholder="100g bundle" onChange={(event) => setField("unit", event.target.value)} disabled={disabled} />

                        <label htmlFor={`${prefix}-note-th`}>หมายเหตุราคา (ไทย)</label>
                        <input id={`${prefix}-note-th`} value={form.priceNoteTh} maxLength={255} onChange={(event) => setField("priceNoteTh", event.target.value)} disabled={disabled} />
                        <label htmlFor={`${prefix}-note-en`}>หมายเหตุราคา (อังกฤษ)</label>
                        <input id={`${prefix}-note-en`} value={form.priceNoteEn} maxLength={255} onChange={(event) => setField("priceNoteEn", event.target.value)} disabled={disabled} />

                        <label htmlFor={`${prefix}-materials-th`}>วัตถุดิบ (ไทย)</label>
                        <textarea id={`${prefix}-materials-th`} rows={2} value={form.materialsTh} maxLength={5000} onChange={(event) => setField("materialsTh", event.target.value)} disabled={disabled} />
                        <label htmlFor={`${prefix}-materials-en`}>วัตถุดิบ (อังกฤษ)</label>
                        <textarea id={`${prefix}-materials-en`} rows={2} value={form.materialsEn} maxLength={5000} onChange={(event) => setField("materialsEn", event.target.value)} disabled={disabled} />

                        <label htmlFor={`${prefix}-certifications`}>มาตรฐานรับรอง (บรรทัดละหนึ่งรายการ)</label>
                        <textarea id={`${prefix}-certifications`} rows={3} value={form.certificationsText} onChange={(event) => setField("certificationsText", event.target.value)} disabled={disabled} />
                    </div>

                    {status === "ready" && error && <p className={styles.Error} role="alert">{error}</p>}
                    {saved && !error && <p className={styles.Saved} role="status">บันทึกข้อมูล Glocal แล้ว</p>}
                    <div className={styles.Actions}>
                        <button type="submit" disabled={disabled}>
                            {saving ? "กำลังบันทึก..." : "บันทึกข้อมูล Glocal"}
                        </button>
                    </div>
                </form>
            )}
        </section>
    );
}
