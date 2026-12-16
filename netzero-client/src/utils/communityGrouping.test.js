import { groupByCommunity } from './communityGrouping';

const ref = (id, th) => ({ id, slug: 'c-' + id, name_th: th, name_en: 'Community ' + id });
const products = [
  { id: 1, community: ref(5, 'ปางแก') },
  { id: 2, community: null },
  { id: 3, community: ref(4, 'ขุนสถาน') },
  { id: 4, community: ref(5, 'ปางแก') },
  { id: 5, community: null }
];

test('puts items without a community first', () => {
  const groups = groupByCommunity(products, product => product.community);
  expect(groups[0]).toEqual({ key: 'none', community: null, items: [products[1], products[4]] });
});

test('sorts community groups by Thai name', () => {
  const groups = groupByCommunity(products, product => product.community);
  expect(groups.map(group => group.key)).toEqual(['none', 'community-4', 'community-5']);
  expect(groups[1].community).toEqual({ id: 4, nameTh: 'ขุนสถาน', nameEn: 'Community 4' });
});

test('keeps item order inside a group', () => {
  const groups = groupByCommunity(products, product => product.community);
  expect(groups[2].items.map(product => product.id)).toEqual([1, 4]);
});

test('returns no groups for no items', () => {
  expect(groupByCommunity([], () => null)).toEqual([]);
});
