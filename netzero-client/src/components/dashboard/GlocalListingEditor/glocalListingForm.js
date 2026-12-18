const text = value => (value === null || value === undefined ? '' : String(value));
const optional = value => text(value).trim() || null;

/** @returns {object} editable form state for a GlocalListing, or the defaults for a product without one */
export function toListingForm(listing) {
  return {
    isPublished: Boolean(listing?.isPublished),
    isPinned: Boolean(listing?.isPinned),
    titleEn: text(listing?.titleEn),
    descriptionEn: text(listing?.descriptionEn),
    priceNoteEn: text(listing?.priceNoteEn),
    unitEn: text(listing?.unitEn),
    materialsEn: text(listing?.materialsEn)
  };
}

/**
 * The PUT /products/:id/glocal-listing body. Empty text becomes null. `isPinned` is sent only for an
 * admin: the server refuses a different value from anyone else and keeps the stored pin when it is omitted.
 */
export function toListingPayload(form, { isAdmin = false } = {}) {
  const payload = {
    isPublished: form.isPublished,
    titleEn: optional(form.titleEn),
    descriptionEn: optional(form.descriptionEn),
    priceNoteEn: optional(form.priceNoteEn),
    unitEn: optional(form.unitEn),
    materialsEn: optional(form.materialsEn)
  };
  if (isAdmin) payload.isPinned = form.isPinned;
  return payload;
}
