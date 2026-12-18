import { PRODUCT_CATEGORIES, categoryLabel, sortCategories } from './productCategories';

test('lists the 7 category codes in order with Thai labels', () => {
  expect(PRODUCT_CATEGORIES).toEqual([
    { value: 'fruit-vegetable', label: 'ผักผลไม้' },
    { value: 'herb', label: 'สมุนไพร' },
    { value: 'food-beverage', label: 'อาหารและเครื่องดื่ม' },
    { value: 'textile', label: 'ผ้าและสิ่งทอ' },
    { value: 'utensil', label: 'เครื่องใช้' },
    { value: 'household', label: 'ของใช้ในครัวเรือน' },
    { value: 'other', label: 'อื่นๆ' }
  ]);
});

test('maps a code to its Thai label', () => {
  expect(categoryLabel('herb')).toBe('สมุนไพร');
});

test('returns an unknown value unchanged', () => {
  expect(categoryLabel('ผักผลไม้')).toBe('ผักผลไม้');
  expect(categoryLabel(undefined)).toBeUndefined();
});

test('sorts unique categories in table order with unknown values last', () => {
  expect(sortCategories(['other', 'ผักผลไม้', 'herb', 'other', 'fruit-vegetable', 'อื่นๆ', 'textile']))
    .toEqual(['fruit-vegetable', 'herb', 'textile', 'other', 'ผักผลไม้', 'อื่นๆ']);
});
