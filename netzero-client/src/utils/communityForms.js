/**
 * Form state and request bodies for community management (design sections 6 and 7).
 * The server validates everything again; these checks only give earlier, clearer messages.
 */

const MAX_EXPERTISE = 10;
const GRADUATION_YEAR_PATTERN = /^[0-9]{4}$/;

const text = value => (value === null || value === undefined ? '' : String(value));
const trimmed = value => text(value).trim();
const toRows = items => (items || []).map(item => ({ th: text(item.th), en: text(item.en) }));
const trimRows = rows => rows.map(item => ({ th: trimmed(item.th), en: trimmed(item.en) }));

const pairOrNull = (th, en) => {
  const pair = { th: trimmed(th), en: trimmed(en) };
  return pair.th || pair.en ? pair : null;
};

function requireBothLanguages(rows, label) {
  if (rows.some(item => !item.th || !item.en)) throw new Error(`${label}แต่ละรายการต้องมีทั้งภาษาไทยและภาษาอังกฤษ`);
  return rows;
}

function requireThai(rows, label) {
  if (rows.some(item => !item.th)) throw new Error(`${label}แต่ละรายการต้องมีภาษาไทย (ภาษาอังกฤษใส่หรือไม่ก็ได้)`);
  return rows;
}

/** The cuDetails a form describes, in the API's shape (design 5.3), trimmed but not yet validated. */
function normalizeCuDetails(form) {
  const year = trimmed(form.graduationYear);
  return {
    researchProjects: trimRows(form.researchProjects),
    collaborations: trimRows(form.collaborations),
    advisor: pairOrNull(form.advisorTh, form.advisorEn),
    faculty: pairOrNull(form.facultyTh, form.facultyEn),
    major: pairOrNull(form.majorTh, form.majorEn),
    graduationYear: GRADUATION_YEAR_PATTERN.test(year) ? Number(year) : year || null
  };
}

/**
 * The same rules as the server: a research project or collaboration needs Thai (English is optional);
 * advisor, faculty and major need either language (`normalizeCuDetails` already made an empty one null).
 * @throws {Error} with a Thai message when a row has no Thai or the graduation year is not 4 digits
 */
function validateCuDetails(details) {
  requireThai(details.researchProjects, 'โครงการวิจัย');
  requireThai(details.collaborations, 'ความร่วมมือ');
  if (details.graduationYear !== null && typeof details.graduationYear !== 'number') {
    throw new Error('ปีที่สำเร็จการศึกษาต้องเป็นตัวเลข 4 หลัก');
  }
  return details;
}

/** @returns {object} editable form state for a ManagedMember (the photo is uploaded, never typed) */
export function toMemberForm(member) {
  const details = member.cuDetails || {};
  return {
    role: member.role,
    isLeader: Boolean(member.isLeader),
    displayNameTh: text(member.displayName?.th),
    displayNameEn: text(member.displayName?.en),
    titleTh: text(member.title?.th),
    titleEn: text(member.title?.en),
    occupationTh: text(member.occupation?.th),
    occupationEn: text(member.occupation?.en),
    expertise: toRows(member.expertise),
    cuAlumni: Boolean(member.cuAlumni),
    researchProjects: toRows(details.researchProjects),
    collaborations: toRows(details.collaborations),
    advisorTh: text(details.advisor?.th),
    advisorEn: text(details.advisor?.en),
    facultyTh: text(details.faculty?.th),
    facultyEn: text(details.faculty?.en),
    majorTh: text(details.major?.th),
    majorEn: text(details.major?.en),
    graduationYear: text(details.graduationYear),
    showOnGlocal: Boolean(member.showOnGlocal),
    memberAgreed: false,
    displayOrder: String(member.displayOrder ?? 0)
  };
}

/**
 * The PATCH body for the fields that changed, in the API's shape; {} when nothing changed.
 * Switching Glocal display on requires the member's recorded agreement (P8). cuDetails is sent whole
 * (the server replaces it), so an edit to one part keeps the others.
 *
 * @throws {Error} with a Thai message for a missing consent, bad expertise, CU details or order
 */
export function buildMemberUpdate(form, member) {
  const original = toMemberForm(member);
  const updates = {};

  if (form.role !== original.role) updates.role = form.role;
  if (Boolean(form.isLeader) !== original.isLeader) updates.isLeader = Boolean(form.isLeader);

  if (trimmed(form.displayNameTh) !== trimmed(original.displayNameTh) ||
    trimmed(form.displayNameEn) !== trimmed(original.displayNameEn)) {
    updates.displayName = { th: trimmed(form.displayNameTh), en: trimmed(form.displayNameEn) };
  }
  if (trimmed(form.titleTh) !== trimmed(original.titleTh) || trimmed(form.titleEn) !== trimmed(original.titleEn)) {
    updates.title = { th: trimmed(form.titleTh), en: trimmed(form.titleEn) };
  }
  if (trimmed(form.occupationTh) !== trimmed(original.occupationTh) ||
    trimmed(form.occupationEn) !== trimmed(original.occupationEn)) {
    updates.occupation = { th: trimmed(form.occupationTh), en: trimmed(form.occupationEn) };
  }

  const expertise = trimRows(form.expertise);
  if (JSON.stringify(expertise) !== JSON.stringify(trimRows(original.expertise))) {
    if (expertise.length > MAX_EXPERTISE) throw new Error('ใส่ความเชี่ยวชาญได้ไม่เกิน 10 รายการ');
    updates.expertise = requireBothLanguages(expertise, 'ความเชี่ยวชาญ');
  }

  if (Boolean(form.cuAlumni) !== original.cuAlumni) updates.cuAlumni = Boolean(form.cuAlumni);

  const cuDetails = normalizeCuDetails(form);
  if (JSON.stringify(cuDetails) !== JSON.stringify(normalizeCuDetails(original))) updates.cuDetails = validateCuDetails(cuDetails);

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

/**
 * The profile of a member with no NetZero account yet. The row needs a display name in at least one
 * language; everything else is edited afterwards.
 * @throws {Error} with a Thai message when both names are empty
 */
export function buildProfileMemberInput({ nameTh, nameEn }) {
  const displayName = { th: trimmed(nameTh), en: trimmed(nameEn) };
  if (!displayName.th && !displayName.en) throw new Error('กรุณาใส่ชื่อที่แสดงอย่างน้อยหนึ่งภาษา');
  return { displayName };
}

export const COMMUNITY_SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const COMMUNITY_REGIONS = ['north', 'northeast', 'central', 'east', 'west', 'south', 'national'];

/** Glocal's community id: lowercase words joined by hyphens, at most 80 characters, not all digits, not 'my'. */
export function isCommunitySlug(value) {
  return typeof value === 'string' && value.length <= 80 && COMMUNITY_SLUG_PATTERN.test(value) &&
    !/^[0-9]+$/.test(value) && value !== 'my';
}

/** @returns {object} editable form state for a Community, or an empty one for null */
export function toCommunityForm(community) {
  return {
    slug: text(community?.slug),
    nameTh: text(community?.name?.th),
    nameEn: text(community?.name?.en),
    type: community?.type || 'community',
    region: text(community?.region),
    province: text(community?.province)
  };
}

/**
 * The POST or PATCH body for a community. The slug is sent only when creating; slugs are never reused.
 * @throws {Error} with a Thai message for a bad slug or a missing name
 */
export function buildCommunityInput(form, { isCreate }) {
  const input = {};
  if (isCreate) {
    const slug = trimmed(form.slug);
    if (!isCommunitySlug(slug)) {
      throw new Error('รหัสชุมชน (slug) ต้องเป็นอักษรอังกฤษตัวเล็กหรือตัวเลขคั่นด้วยขีด เช่น hmong-nan-khun-sathan');
    }
    input.slug = slug;
  }
  const nameTh = trimmed(form.nameTh);
  const nameEn = trimmed(form.nameEn);
  if (!nameTh || !nameEn) throw new Error('กรุณาใส่ชื่อชุมชนทั้งภาษาไทยและภาษาอังกฤษ');
  return {
    ...input,
    nameTh,
    nameEn,
    type: form.type || 'community',
    region: trimmed(form.region) || null,
    province: trimmed(form.province) || null
  };
}
