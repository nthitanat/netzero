/**
 * Product categories: one list of 7 codes, shown with Thai labels.
 * The server stores and validates the code (see netzero-server productCategories).
 */
export const PRODUCT_CATEGORIES = [
  { value: 'fruit-vegetable', label: 'ผักผลไม้' },
  { value: 'herb', label: 'สมุนไพร' },
  { value: 'food-beverage', label: 'อาหารและเครื่องดื่ม' },
  { value: 'textile', label: 'ผ้าและสิ่งทอ' },
  { value: 'utensil', label: 'เครื่องใช้' },
  { value: 'household', label: 'ของใช้ในครัวเรือน' },
  { value: 'other', label: 'อื่นๆ' }
];

/** Thai label for a category code; an unknown value is returned as it is. */
export const categoryLabel = (code) => {
  const found = PRODUCT_CATEGORIES.find((category) => category.value === code);
  return found ? found.label : code;
};

/**
 * Unique category values in the table's order (PRODUCT_CATEGORIES);
 * unknown values come last, in first-seen order.
 */
export const sortCategories = (codes) => {
  const rank = (code) => {
    const index = PRODUCT_CATEGORIES.findIndex((category) => category.value === code);
    return index === -1 ? PRODUCT_CATEGORIES.length : index;
  };
  return [...new Set(codes)].sort((a, b) => rank(a) - rank(b));
};
