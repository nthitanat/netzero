import { toListingForm, toListingPayload } from './glocalListingForm';

const savedListing = {
  productId: 9004,
  isPublished: true,
  isPinned: true,
  titleEn: 'Pumpkin shoots',
  descriptionEn: null,
  priceNoteEn: 'Per bundle',
  unitEn: '100g bundle',
  materialsEn: null
};

const LISTING_KEYS = ['descriptionEn', 'isPublished', 'materialsEn', 'priceNoteEn', 'titleEn', 'unitEn'];

test('fills defaults when there is no listing', () => {
  expect(toListingForm(null)).toEqual({
    isPublished: false, isPinned: false, titleEn: '', descriptionEn: '', priceNoteEn: '', unitEn: '', materialsEn: ''
  });
});

test('reads only the listing fields', () => {
  expect(toListingForm({ ...savedListing, category: 'vegetable', certifications: ['GAP'] })).toEqual({
    isPublished: true, isPinned: true, titleEn: 'Pumpkin shoots', descriptionEn: '', priceNoteEn: 'Per bundle',
    unitEn: '100g bundle', materialsEn: ''
  });
});

test('payload has only listing fields', () => {
  const payload = toListingPayload({ ...toListingForm(savedListing), category: 'vegetable', certificationsText: 'GAP' }, { isAdmin: false });
  expect(Object.keys(payload).sort()).toEqual(LISTING_KEYS);
});

test('payload omits isPinned for a non-admin', () => {
  const payload = toListingPayload(toListingForm(savedListing), { isAdmin: false });
  expect(payload).not.toHaveProperty('isPinned');
  expect(toListingPayload(toListingForm(savedListing))).not.toHaveProperty('isPinned');
});

test('payload includes isPinned for an admin', () => {
  expect(toListingPayload(toListingForm(savedListing), { isAdmin: true }).isPinned).toBe(true);
  expect(toListingPayload(toListingForm({ ...savedListing, isPinned: false }), { isAdmin: true }).isPinned).toBe(false);
});

test('empty text becomes null', () => {
  const form = { ...toListingForm(savedListing), titleEn: '  ', descriptionEn: '', priceNoteEn: ' ', unitEn: '', materialsEn: '\n' };
  expect(toListingPayload(form, { isAdmin: true })).toEqual({
    isPublished: true, isPinned: true, titleEn: null, descriptionEn: null, priceNoteEn: null, unitEn: null, materialsEn: null
  });
});

test('trims text', () => {
  expect(toListingPayload({ ...toListingForm(savedListing), titleEn: ' Pumpkin ' }, { isAdmin: false }).titleEn).toBe('Pumpkin');
});
