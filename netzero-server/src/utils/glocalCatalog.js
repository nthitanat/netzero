// Pure constants shared by the community and Glocal catalog validators.
const GLOCAL_CATEGORIES = Object.freeze([
  'vegetable',
  'fruit',
  'herb',
  'textile',
  'food-beverage',
  'event'
]);
const COMMUNITY_SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function isCommunitySlug(value) {
  return (
    typeof value === 'string' &&
    value.length <= 80 &&
    COMMUNITY_SLUG_PATTERN.test(value) &&
    !/^[0-9]+$/.test(value) &&
    value !== 'my'
  );
}

module.exports = { GLOCAL_CATEGORIES, COMMUNITY_SLUG_PATTERN, isCommunitySlug };
