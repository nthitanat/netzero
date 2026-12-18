import React from "react";
import styles from "./GlocalListingEditor.module.scss";
import useGlocalListingEditor from "./useGlocalListingEditor";
import { useAuth } from "../../../contexts/AuthContext";
import { isAdmin } from "../../../utils/communityAccess";

/**
 * Edits and publishes a saved product's Glocal listing (P5). Shown only to heads of the
 * product's community and admins; the server still decides, and its refusal is shown as it comes.
 * Only the English copy and the published and pinned flags live here; the Thai text, category and
 * price stay on the product itself. Only an admin sees and sends the pin.
 *
 * Props:
 * - productId (number, required): a saved product
 * - productTitle (string, optional): the product's Thai name, shown read-only at the top
 */
export default function GlocalListingEditor({ productId, productTitle }) {
    const { user } = useAuth();
    const admin = isAdmin(user);
    const { form, setField, status, error, saving, saved, save } = useGlocalListingEditor(productId, { isAdmin: admin });
    const disabled = status !== "ready" || saving;
    const prefix = `glocal-${productId}`;

    return (
        <section className={styles.Editor} aria-labelledby={`${prefix}-title`}>
            <h3 id={`${prefix}-title`}>ข้อมูลบน Glocal</h3>
            {productTitle && <p className={styles.ProductTitle}>{productTitle}</p>}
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
                        {admin && (
                            <label>
                                <input type="checkbox" checked={form.isPinned} onChange={(event) => setField("isPinned", event.target.checked)} disabled={disabled} />
                                ปักหมุด
                            </label>
                        )}
                    </div>

                    <div className={styles.Grid}>
                        <label htmlFor={`${prefix}-title-en`}>ชื่อสินค้า (อังกฤษ)</label>
                        <input id={`${prefix}-title-en`} value={form.titleEn} maxLength={255} onChange={(event) => setField("titleEn", event.target.value)} disabled={disabled} />

                        <label htmlFor={`${prefix}-description-en`}>รายละเอียด (อังกฤษ)</label>
                        <textarea id={`${prefix}-description-en`} rows={3} value={form.descriptionEn} maxLength={5000} onChange={(event) => setField("descriptionEn", event.target.value)} disabled={disabled} />

                        <label htmlFor={`${prefix}-note-en`}>หมายเหตุราคา (อังกฤษ)</label>
                        <input id={`${prefix}-note-en`} value={form.priceNoteEn} maxLength={255} onChange={(event) => setField("priceNoteEn", event.target.value)} disabled={disabled} />

                        <label htmlFor={`${prefix}-unit-en`}>หน่วย (อังกฤษ)</label>
                        <input id={`${prefix}-unit-en`} value={form.unitEn} maxLength={100} placeholder="100g bundle" onChange={(event) => setField("unitEn", event.target.value)} disabled={disabled} />

                        <label htmlFor={`${prefix}-materials-en`}>วัตถุดิบ (อังกฤษ)</label>
                        <textarea id={`${prefix}-materials-en`} rows={2} value={form.materialsEn} maxLength={5000} onChange={(event) => setField("materialsEn", event.target.value)} disabled={disabled} />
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
