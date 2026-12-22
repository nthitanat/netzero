const Community = require('../models/Community');
const CommunityMember = require('../models/CommunityMember');
const { applicationError } = require('../errors/applicationError');

const COMMUNITY_ROLES_ALLOWED = Object.freeze({
  member: Object.freeze(['head', 'member']),
  head: Object.freeze(['head'])
});

function actorId(actor) {
  return actor.userId ?? actor.id;
}

function isAdmin(actor) {
  return actor.role === 'admin';
}

async function getCommunityRole({ actor, communityId }, context = {}) {
  if (communityId === null || communityId === undefined) return null;
  return CommunityMember.findRole({ communityId, userId: actorId(actor) }, context);
}

async function isHeadOf({ actor, communityId }, context) {
  return (await getCommunityRole({ actor, communityId }, context)) === 'head';
}

async function listHeadCommunityIds({ actor }, context = {}) {
  return new Set(await CommunityMember.listHeadCommunityIds({ userId: actorId(actor) }, context));
}

function isProductManager({ actor, product, headCommunityIds }) {
  return (
    isAdmin(actor) ||
    product.ownerId === actorId(actor) ||
    (product.communityId !== null &&
      product.communityId !== undefined &&
      headCommunityIds.has(product.communityId))
  );
}

async function canManageProduct({ actor, product }, context = {}) {
  if (isAdmin(actor) || product.ownerId === actorId(actor)) return true;
  return isHeadOf({ actor, communityId: product.communityId }, context);
}

async function assertCanManageProduct(input, context) {
  if (!(await canManageProduct(input, context))) {
    throw applicationError('FORBIDDEN', 'Product not found or access denied');
  }
}

// Reservation rule O2: the creator and the heads of the product's community cannot reserve it.
async function isProductCreatorOrHead({ actor, product }, context = {}) {
  if (product.ownerId === actorId(actor)) return true;
  return isHeadOf({ actor, communityId: product.communityId }, context);
}

async function canManageEvent({ actor, event }, context = {}) {
  if (isAdmin(actor)) return true;
  if (event.organizerId !== null && event.organizerId === actorId(actor)) return true;
  return isHeadOf({ actor, communityId: event.communityId }, context);
}

async function assertCanManageEvent(input, context) {
  if (!(await canManageEvent(input, context))) {
    throw applicationError('FORBIDDEN', 'User does not have permission to access this event');
  }
}

async function assertCanUseCommunity({ actor, communityId, requiredRole }, { tx } = {}) {
  const allowedRoles = COMMUNITY_ROLES_ALLOWED[requiredRole];
  if (!allowedRoles) throw new Error('Unknown community role requirement');
  const community = await Community.lockForShare(communityId, { tx });
  if (!community) throw applicationError('NOT_FOUND', 'Community not found');
  if (community.status !== 'active') throw applicationError('CONFLICT', 'Community is archived');
  if (isAdmin(actor)) return community;
  const role = await CommunityMember.findRole(
    { communityId, userId: actorId(actor) },
    { tx, lock: 'share' }
  );
  if (!allowedRoles.includes(role)) {
    throw applicationError('FORBIDDEN', 'Not allowed in this community');
  }
  return community;
}

// U6: an admin, or an active head of the community, edits its profile. Heads are refused on an
// archived community (409) and an admin is not. Rights are decided before the archived state,
// so a stranger learns nothing about it. Locks the community FOR SHARE, then the member row.
async function assertCanEditProfile({ actor, communityId }, { tx } = {}) {
  const community = await Community.lockForShare(communityId, { tx });
  if (!community) throw applicationError('NOT_FOUND', 'Community not found');
  if (isAdmin(actor)) return community;
  const role = await CommunityMember.findRole(
    { communityId, userId: actorId(actor) },
    { tx, lock: 'share' }
  );
  if (role !== 'head') throw applicationError('FORBIDDEN', 'Not allowed in this community');
  if (community.status !== 'active') throw applicationError('CONFLICT', 'Community is archived');
  return community;
}

module.exports = {
  isAdmin,
  getCommunityRole,
  listHeadCommunityIds,
  isProductManager,
  canManageProduct,
  assertCanManageProduct,
  isProductCreatorOrHead,
  canManageEvent,
  assertCanManageEvent,
  assertCanUseCommunity,
  assertCanEditProfile
};
