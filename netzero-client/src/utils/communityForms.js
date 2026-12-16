/**
 * Form state and request bodies for community management (design sections 6 and 7).
 * The server validates everything again; these checks only give earlier, clearer messages.
 */

// O4: member photos are Glocal asset paths only.
export const PHOTO_PATH_PATTERN = /^images\/[a-z0-9][a-z0-9/_.-]*\.(jpe?g|png|webp)$/;
const MAX_EXPERTISE = 10;

const text = value => (value === null || value === undefined ? '' : String(value));
const trimmed = value => text(value).trim();

/** @returns {object} editable form state for a ManagedMember */
export function toMemberForm(member) {
  return {
    role: member.role,
    displayNameTh: text(member.displayName?.th),
    displayNameEn: text(member.displayName?.en),
    titleTh: text(member.title?.th),
    titleEn: text(member.title?.en),
    expertise: (member.expertise || []).map(item => ({ th: text(item.th), en: text(item.en) })),
    photoUrl: text(member.photoUrl),
    showOnGlocal: Boolean(member.showOnGlocal),
    memberAgreed: false,
    displayOrder: String(member.displayOrder ?? 0)
  };
}

/**
 * The PATCH body for the fields that changed, in the API's shape; {} when nothing changed.
 * Switching Glocal display on requires the member's recorded agreement (P8).
 *
 * @throws {Error} with a Thai message for a missing consent, bad expertise, photo path or order
 */
export function buildMemberUpdate(form, member) {
  const original = toMemberForm(member);
  const updates = {};

  if (form.role !== original.role) updates.role = form.role;

  if (trimmed(form.displayNameTh) !== trimmed(original.displayNameTh) ||
    trimmed(form.displayNameEn) !== trimmed(original.displayNameEn)) {
    updates.displayName = { th: trimmed(form.displayNameTh), en: trimmed(form.displayNameEn) };
  }
  if (trimmed(form.titleTh) !== trimmed(original.titleTh) || trimmed(form.titleEn) !== trimmed(original.titleEn)) {
    updates.title = { th: trimmed(form.titleTh), en: trimmed(form.titleEn) };
  }

  const expertise = form.expertise.map(item => ({ th: trimmed(item.th), en: trimmed(item.en) }));
  if (JSON.stringify(expertise) !== JSON.stringify(original.expertise.map(item => ({ th: trimmed(item.th), en: trimmed(item.en) })))) {
    if (expertise.length > MAX_EXPERTISE) throw new Error('ใส่ความเชี่ยวชาญได้ไม่เกิน 10 รายการ');
    if (expertise.some(item => !item.th || !item.en)) {
      throw new Error('ความเชี่ยวชาญแต่ละรายการต้องมีทั้งภาษาไทยและภาษาอังกฤษ');
    }
    updates.expertise = expertise;
  }

  const photoUrl = trimmed(form.photoUrl);
  if (photoUrl !== trimmed(original.photoUrl)) {
    if (photoUrl && (!PHOTO_PATH_PATTERN.test(photoUrl) || photoUrl.includes('..'))) {
      throw new Error('รูปภาพต้องเป็นไฟล์ใน images/ ของ Glocal (jpg, png หรือ webp)');
    }
    updates.photoUrl = photoUrl || null;
  }

  if (form.showOnGlocal !== original.showOnGlocal) {
    if (form.showOnGlocal && !form.memberAgreed) {
      throw new Error('กรุณายืนยันว่าสมาชิกยินยอมให้แสดงข้อมูลบน Glocal แล้ว');
    }
    updates.showOnGlocal = form.showOnGlocal;
    if (form.showOnGlocal) updates.memberAgreed = true;
  }

  if (trimmed(form.displayOrder) !== trimmed(original.displayOrder)) {
    const displayOrder = Number(trimmed(form.displayOrder));
    if (!Number.isInteger(displayOrder) || displayOrder < 0) throw new Error('ลำดับการแสดงต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป');
    updates.displayOrder = displayOrder;
  }

  return updates;
}
