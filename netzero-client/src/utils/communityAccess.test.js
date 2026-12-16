import {
  canEditGlocalListing,
  canManageCommunities,
  canSkipProductSurvey,
  canUseEventDashboard,
  canUseSellerDashboard,
  headedCommunityIds,
  isHeadOf,
  resolveAccess
} from './communityAccess';

const admin = { id: 1, role: 'admin' };
const seller = { id: 2, role: 'seller' };
const plainUser = { id: 3, role: 'user' };
const legacyHead = { id: 4, role: 'community_head' };
const community = id => ({ id, slug: 'community-' + id, name: { th: 'ชุมชน ' + id, en: 'Community ' + id }, status: 'active' });
const memberOf4 = [{ community: community(4), role: 'member' }];
const headOf4 = [{ community: community(4), role: 'head' }, { community: community(5), role: 'member' }];

test('lists only the communities a user heads', () => {
  expect(headedCommunityIds(headOf4)).toEqual([4]);
  expect(isHeadOf(headOf4, 4)).toBe(true);
  expect(isHeadOf(headOf4, 5)).toBe(false);
  expect(isHeadOf(headOf4, null)).toBe(false);
});

test('a head with role seller can use the event dashboard', () => {
  expect(canUseEventDashboard(seller, headOf4)).toBe(true);
  expect(canUseEventDashboard(seller, [])).toBe(false);
});

test('a plain member can use the seller dashboard but not the event dashboard', () => {
  expect(canUseSellerDashboard(plainUser, memberOf4)).toBe(true);
  expect(canUseEventDashboard(plainUser, memberOf4)).toBe(false);
  expect(canUseSellerDashboard(plainUser, [])).toBe(false);
  expect(canUseSellerDashboard(seller, [])).toBe(true);
  expect(canUseSellerDashboard(null, [])).toBe(false);
});

test('the legacy role keeps both dashboards and the survey skip', () => {
  expect(canUseSellerDashboard(legacyHead, [])).toBe(true);
  expect(canUseEventDashboard(legacyHead, [])).toBe(true);
  expect(canSkipProductSurvey(legacyHead, [], null)).toBe(true);
});

test('only heads of the community and admins manage communities', () => {
  expect(canManageCommunities(admin, [])).toBe(true);
  expect(canManageCommunities(seller, headOf4)).toBe(true);
  expect(canManageCommunities(plainUser, memberOf4)).toBe(false);
  expect(canManageCommunities(legacyHead, [])).toBe(false);
});

test("only heads of the product's community or admins skip the survey", () => {
  expect(canSkipProductSurvey(seller, headOf4, 4)).toBe(true);
  expect(canSkipProductSurvey(seller, headOf4, 5)).toBe(false);
  expect(canSkipProductSurvey(seller, headOf4, null)).toBe(false);
  expect(canSkipProductSurvey(admin, [], null)).toBe(true);
  expect(canSkipProductSurvey(null, [], 4)).toBe(false);
});

test('an admin edits listings of products without a community, a head does not', () => {
  expect(canEditGlocalListing(admin, [], { community_id: null })).toBe(true);
  expect(canEditGlocalListing(seller, headOf4, { community_id: null })).toBe(false);
  expect(canEditGlocalListing(seller, headOf4, { community_id: 4 })).toBe(true);
  expect(canEditGlocalListing(seller, headOf4, { community_id: 5 })).toBe(false);
  expect(canEditGlocalListing(legacyHead, [], { community_id: 4 })).toBe(false);
});

test('reports checking while memberships load', () => {
  expect(resolveAccess({ allowed: false, user: plainUser, membershipStatus: 'loading' })).toBe('checking');
  expect(resolveAccess({ allowed: false, user: plainUser, membershipStatus: 'idle' })).toBe('checking');
  expect(resolveAccess({ allowed: false, user: plainUser, membershipStatus: 'failed' })).toBe('denied');
  expect(resolveAccess({ allowed: false, user: plainUser, membershipStatus: 'ready' })).toBe('denied');
  expect(resolveAccess({ allowed: false, user: null, membershipStatus: 'idle' })).toBe('denied');
  expect(resolveAccess({ allowed: true, user: plainUser, membershipStatus: 'loading' })).toBe('allowed');
});
