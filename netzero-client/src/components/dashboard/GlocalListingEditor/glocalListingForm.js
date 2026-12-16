// Glocal's catalog categories, in the order the server validates them (design section 5).
export const GLOCAL_CATEGORIES = [
  { value: 'vegetable', label: 'ผัก' },
  { value: 'fruit', label: 'ผลไม้' },
  { value: 'herb', label: 'สมุนไพร' },
  { value: 'textile', label: 'ผ้าและสิ่งทอ' },
  { value: 'food-beverage', label: 'อาหารและเครื่องดื่ม' },
  { value: 'event', label: 'กิจกรรม' }
];

const MAX_CERTIFICATIONS = 20;
const MAX_CERTIFICATION_LENGTH = 100;

const text = value => (value === null || value === undefined ? '' : String(value));
const optional = value => text(value).trim() || null;

/** @returns {object} editable form state for a GlocalListing, or the defaults for a product without one */
export function toListingForm(listing) {
  return {
    isPublished: Boolean(listing?.isPublished),
    isPinned: Boolean(listing?.isPinned),
    titleEn: text(listing?.titleEn),
    descriptionEn: text(listing?.descriptionEn),
    category: text(listing?.category),
    unit: text(listing?.unit),
    priceOnRequest: Boolean(listing?.priceOnRequest),
    priceNoteTh: text(listing?.priceNote?.th),
    priceNoteEn: text(listing?.priceNote?.en),
    materialsTh: text(listing?.materials?.th),
    materialsEn: text(listing?.materials?.en),
    certificationsText: (listing?.certifications || []).join('\n')
  };
}

/**
 * The PUT /products/:id/glocal-listing body. Empty text becomes null; certifications are one per line.
 * @throws {Error} with a Thai message when no category is chosen or the certifications are too many or too long
 */
export function toListingPayload(form) {
  if (!form.category) throw new Error('กรุณาเลือกหมวดหมู่บน Glocal');
  const certifications = form.certificationsText.split('\n').map(line => line.trim()).filter(Boolean);
  if (certifications.length > MAX_CERTIFICATIONS) throw new Error('ใส่มาตรฐานรับรองได้ไม่เกิน 20 รายการ');
  if (certifications.some(item => item.length > MAX_CERTIFICATION_LENGTH)) {
    throw new Error('มาตรฐานรับรองแต่ละรายการยาวได้ไม่เกิน 100 ตัวอักษร');
  }
  return {
    isPublished: form.isPublished,
    isPinned: form.isPinned,
    titleEn: optional(form.titleEn),
    descriptionEn: optional(form.descriptionEn),
    category: form.category,
    unit: optional(form.unit),
    priceOnRequest: form.priceOnRequest,
    priceNote: { th: optional(form.priceNoteTh), en: optional(form.priceNoteEn) },
    materials: { th: optional(form.materialsTh), en: optional(form.materialsEn) },
    certifications
  };
}
