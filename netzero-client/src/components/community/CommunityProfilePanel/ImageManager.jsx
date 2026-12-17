import React, { useState } from "react";
import styles from "./CommunityProfilePanel.module.scss";
import OrderedListEditor from "./OrderedListEditor";
import { PairFields } from "./ProfileForm";

const IMAGE_TYPES = "image/jpeg,image/png,image/gif,image/webp";

/**
 * One optional image with upload (replace) and, when `onRemove` is given, remove, for the cover (replace only: a published page needs one), a timeline item or a video thumbnail.
 * The picture is the public URL the API returned; its alt text is edited for gallery images only.
 *
 * Props:
 * - image (object | null): { url, alt: { th, en } }
 * - label (string, required): names the control, e.g. "รูปปก"
 * - id (string, required): unique input id
 * - pending (boolean): a change is being saved
 * - onUpload (function, required): (file) => Promise<boolean>
 * - onRemove (function): () => Promise<boolean>; omit for the cover, which is replaced by upload and never removed
 */
export function ImageSlot({ image, label, id, pending = false, onUpload, onRemove }) {
    const handleFile = async (event) => {
        const input = event.target;
        const [file] = input.files;
        if (!file) return;
        await onUpload(file);
        input.value = "";
    };
    return (
        <div className={styles.ImageSlot}>
            {image ? <img className={styles.Thumb} src={image.url} alt={image.alt.th || image.alt.en || label} /> : <span className={styles.Muted}>ยังไม่มี{label}</span>}
            <div className={styles.SectionRow}>
                <label htmlFor={id}>{image ? `เปลี่ยน${label}` : `อัปโหลด${label}`}</label>
                <input id={id} type="file" accept={IMAGE_TYPES} onChange={handleFile} disabled={pending} />
                {image && onRemove && <button type="button" onClick={onRemove} disabled={pending}>{`ลบ${label}`}</button>}
            </div>
        </div>
    );
}

function GalleryItem({ image, index, pending, onSaveAlt }) {
    const [alt, setAlt] = useState(image.alt);
    const n = index + 1;
    return (
        <div className={styles.GalleryItem}>
            <img className={styles.Thumb} src={image.url} alt={image.alt.th || image.alt.en || `รูปที่ ${n}`} />
            <div className={styles.Grid}>
                <PairFields idPrefix={`gallery-alt-${image.id}`} label={`คำอธิบายรูป ${n}`} value={alt} maxLength={255} disabled={pending} onChange={setAlt} />
            </div>
            <button type="button" aria-label={`บันทึกคำอธิบายรูป ${n}`} onClick={() => onSaveAlt(image.id, { th: alt.th.trim(), en: alt.en.trim() })} disabled={pending}>
                บันทึกคำอธิบาย
            </button>
        </div>
    );
}

/**
 * The cover (one picture, replaced by a new upload) and the gallery (several uploads at once, alt text, move up or down, remove). The cover has no remove action.
 * The server limits a request to 10 files and the gallery to 60 and refuses a whole batch for one bad file; its message is
 * shown by the panel.
 *
 * Props:
 * - cover (object | null), gallery (array, in order): images from the editor data
 * - pending (boolean): a change is being saved
 * - images (object, required): the hook's `images` actions
 * - onRemoveImage (function, required): (image) => void for a gallery image; the caller confirms and removes
 */
export default function ImageManager({ cover, gallery, pending = false, images, onRemoveImage }) {
    const handleGallery = async (event) => {
        const input = event.target;
        const files = Array.from(input.files);
        if (files.length === 0) return;
        await images.uploadGallery(files);
        input.value = "";
    };
    const handleMove = (from, to) => {
        const ids = gallery.map((image) => image.id);
        ids.splice(to, 0, ids.splice(from, 1)[0]);
        images.reorder(ids);
    };

    return (
        <div>
            <fieldset className={styles.Section} disabled={pending}>
                <legend>รูปปก (Cover)</legend>
                <ImageSlot image={cover} label="รูปปก" id="cover-upload" pending={pending} onUpload={images.uploadCover} />
            </fieldset>
            <fieldset className={styles.Section} disabled={pending}>
                <legend>แกลเลอรี (Gallery) — {gallery.length} / 60</legend>
                <div className={styles.SectionRow}>
                    <label htmlFor="gallery-upload">เพิ่มรูปในแกลเลอรี</label>
                    <input id="gallery-upload" type="file" accept={IMAGE_TYPES} multiple onChange={handleGallery} />
                    <span className={styles.Muted}>ครั้งละไม่เกิน 10 รูป รวมไม่เกิน 60 รูป</span>
                </div>
            </fieldset>
            {gallery.length === 0 ? (
                <p className={styles.Muted}>ยังไม่มีรูปในแกลเลอรี</p>
            ) : (
                <OrderedListEditor
                    items={gallery}
                    itemLabel="รูปในแกลเลอรี"
                    disabled={pending}
                    onMove={handleMove}
                    onRemove={(image) => onRemoveImage(image)}
                    renderItem={(image, index) => <GalleryItem image={image} index={index} pending={pending} onSaveAlt={images.updateAlt} />}
                />
            )}
        </div>
    );
}
