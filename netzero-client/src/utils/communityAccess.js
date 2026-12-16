/**
 * What the community menus, selectors and editors show (design sections 6 and 8).
 * Display only: the server decides every right and its refusals are shown as they come.
 *
 * `user` is the signed-in user or null. `memberships` is AuthContext's
 * `Array<{ community: { id, slug, name: { th, en }, status }, role: 'head' | 'member' }>`.
 */

// Transitional: accepted until rollout step 6 removes the role from the API. Remove at step 6,
// together with its label in utils/userFormatting.js.
export const LEGACY_COMMUNITY_HEAD_ROLE = 'community_head';

export const isAdmin = user => user?.role === 'admin';

const hasLegacyHeadRole = user => user?.role === LEGACY_COMMUNITY_HEAD_ROLE;

const membershipList = memberships => (Array.isArray(memberships) ? memberships : []);

export function headedCommunityIds(memberships) {
  return membershipList(memberships)
    .filter(membership => membership.role === 'head')
    .map(membership => membership.community.id);
}

export function isHeadOf(memberships, communityId) {
  if (communityId === null || communityId === undefined) return false;
  return headedCommunityIds(memberships).includes(Number(communityId));
}

export function canUseSellerDashboard(user, memberships) {
  if (!user) return false;
  return user.role === 'seller' || isAdmin(user) || hasLegacyHeadRole(user) ||
    membershipList(memberships).length > 0;
}

export function canUseEventDashboard(user, memberships) {
  if (!user) return false;
  return isAdmin(user) || hasLegacyHeadRole(user) || headedCommunityIds(memberships).length > 0;
}

// No legacy fallback: before rollout step 4 nobody has a membership to manage.
export function canManageCommunities(user, memberships) {
  if (!user) return false;
  return isAdmin(user) || headedCommunityIds(memberships).length > 0;
}

// P15: admins and heads of the product's community.
export function canSkipProductSurvey(user, memberships, communityId) {
  if (!user) return false;
  return isAdmin(user) || hasLegacyHeadRole(user) || isHeadOf(memberships, communityId);
}

// P5: heads of the product's community and admins; admins only when it has no community.
export function canEditGlocalListing(user, memberships, product) {
  if (!user || !product) return false;
  return isAdmin(user) || isHeadOf(memberships, product.community_id);
}

/**
 * @returns {'allowed' | 'checking' | 'denied'} 'checking' while a signed-in user's memberships
 * may still grant access, so a page shows a loading state instead of "no access".
 */
export function resolveAccess({ allowed, user, membershipStatus }) {
  if (allowed) return 'allowed';
  if (user && (membershipStatus === 'idle' || membershipStatus === 'loading')) return 'checking';
  return 'denied';
}
