import { toCommunityOption } from './communityAccess';

/**
 * Groups dashboard items by community (P12): items without a community first (key 'none'),
 * then one group per community (key 'community-<id>') sorted by Thai name. Item order is kept.
 *
 * @param {Array} items
 * @param {(item) => object | null} communityOf returns the item's community ref, or null
 * @returns {Array<{ key: string, community: { id, nameTh, nameEn } | null, items: Array }>}
 */
export function groupByCommunity(items, communityOf) {
  const ungrouped = [];
  const groups = new Map();
  for (const item of items) {
    const community = communityOf(item);
    if (!community) {
      ungrouped.push(item);
      continue;
    }
    if (!groups.has(community.id)) {
      groups.set(community.id, { key: 'community-' + community.id, community: toCommunityOption(community), items: [] });
    }
    groups.get(community.id).items.push(item);
  }
  const communityGroups = [...groups.values()]
    .sort((left, right) => left.community.nameTh.localeCompare(right.community.nameTh, 'th'));
  return ungrouped.length > 0
    ? [{ key: 'none', community: null, items: ungrouped }, ...communityGroups]
    : communityGroups;
}

export default groupByCommunity;
