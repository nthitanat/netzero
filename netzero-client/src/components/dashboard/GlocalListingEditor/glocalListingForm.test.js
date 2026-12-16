import { toListingForm, toListingPayload } from './glocalListingForm';

const savedListing = {
  productId: 9004,
  isPublished: true,
  isPinned: false,
  titleEn: 'Pumpkin shoots',
  descriptionEn: null,
  category: 'vegetable',
  unit: '100g bundle',
  priceOnRequest: false,
  priceNote: { th: null, en: null },
  materials: { th: 'ยอดฟักทอง', en: null },
  certifications: ['Organic Thailand', 'PGS']
};

test('fills defaults when there is no listing', () => {
  expect(toListingForm(null)).toEqual({
    isPublished: false, isPinned: false, titleEn: '', descriptionEn: '', category: '', unit: '',
    priceOnRequest: false, priceNoteTh: '', priceNoteEn: '', materialsTh: '', materialsEn: '', certificationsText: ''
  });
});

test('round-trips a saved listing', () => {
  const { productId, ...body } = savedListing;
  expect(toListingPayload(toListingForm(savedListing))).toEqual(body);
});

test('splits certifications by line and drops blanks', () => {
  const form = { ...toListingForm(savedListing), certificationsText: ' GAP \n\n  Organic Thailand\n   ' };
  expect(toListingPayload(form).certifications).toEqual(['GAP', 'Organic Thailand']);
});

test('requires a category', () => {
  expect(() => toListingPayload({ ...toListingForm(savedListing), category: '' })).toThrow('หมวดหมู่');
});

test('rejects more than 20 certifications or one longer than 100 characters', () => {
  const many = Array.from({ length: 21 }, (_, index) => 'Cert ' + index).join('\n');
  expect(() => toListingPayload({ ...toListingForm(savedListing), certificationsText: many })).toThrow('20');
  expect(() => toListingPayload({ ...toListingForm(savedListing), certificationsText: 'x'.repeat(101) })).toThrow('100');
});
