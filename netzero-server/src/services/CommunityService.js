const config = require('../config/env');
const Community = require('../models/Community');
const CommunityMember = require('../models/CommunityMember');
const User = require('../models/User');
const { withTransaction } = require('../config/database');
const { applicationError } = require('../errors/applicationError');
const { getCommunityRole, assertCanUseCommunity } = require('./CommunityAccessService');

const DEFAULT_PAGE_SIZE = config.pagination.defaultPageSize;
const MAX_PAGE_SIZE = config.pagination.maxPageSize;

function actorId(actor) {
  return actor.userId ?? actor.id;
}

function isAdmin(actor) {
  return actor.role === 'admin';
}

function pageOptions({ limit, offset } = {}) {
  return {
    limit: Math.min(limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
    offset: offset ?? 0
  };
}

function withoutEmail(member) {
  const { email, ...rest } = member;
  return rest;
}

async function attachPublicMembers(communities) {
  const members = await CommunityMember.listPublicMembers({
    communityIds: communities.map((community) => community.communityId)
  });
  return communities.map((community) => ({
    ...community,
    members: members.filter((member) => member.communityId === community.communityId)
  }));
}

async function listCommunities({ page }) {
  return attachPublicMembers(await Community.findAll({ status: 'active', ...pageOptions(page) }));
}

async function listAllCommunities({ page }) {
  return Community.findAllWithHeadCounts(pageOptions(page));
}

async function getCommunityBySlug({ slug }) {
  const community = await Community.findBySlug(slug);
  if (!community || community.status !== 'active') {
    throw applicationError('NOT_FOUND', 'Community not found');
  }
  return (await attachPublicMembers([community]))[0];
}

async function listMyCommunities({ actor }) {
  return CommunityMember.listForUser({ userId: actorId(actor) });
}

async function createCommunity({ data }, context) {
  return withTransaction(async (tx) => {
    try {
      const communityId = await Community.insert(data, { tx });
      return Community.findById(communityId, { tx });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw applicationError('CONFLICT', 'Community slug already exists', { cause: error });
      }
      throw error;
    }
  }, context);
}

async function updateCommunity({ communityId, updates }, context) {
  return withTransaction(async (tx) => {
    if (!(await Community.lockForShare(communityId, { tx }))) {
      throw applicationError('NOT_FOUND', 'Community not found');
    }
    await Community.updateById({ communityId, updates }, { tx });
    return Community.findById(communityId, { tx });
  }, context);
}

async function listMembers({ actor, communityId }) {
  if (!(await Community.findById(communityId))) {
    throw applicationError('NOT_FOUND', 'Community not found');
  }
  if (!isAdmin(actor) && (await getCommunityRole({ actor, communityId })) !== 'head') {
    throw applicationError('FORBIDDEN', 'Only a head of this community can see its members');
  }
  const members = await CommunityMember.listMembers({ communityId });
  return isAdmin(actor) ? members : members.map(withoutEmail);
}

async function addMember({ actor, communityId, data }, context) {
  return withTransaction(async (tx) => {
    await assertCanUseCommunity({ actor, communityId, requiredRole: 'head' }, { tx });
    const account = await User.findByEmail(data.email, { tx });
    if (!account || !account.isActive) throw applicationError('NOT_FOUND', 'Account not found');
    try {
      await CommunityMember.insert(
        { communityId, userId: account.userId, role: data.role, addedBy: actorId(actor) },
        { tx }
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw applicationError('CONFLICT', 'Already a member', { cause: error });
      }
      throw error;
    }
    const member = await CommunityMember.findMember(
      { communityId, userId: account.userId },
      { tx }
    );
    return isAdmin(actor) ? member : withoutEmail(member);
  }, context);
}

// Every member change locks the community's head rows first, in user order, then the target
// row. One lock order for all changes keeps concurrent demotions from deadlocking.
async function lockMemberChange({ actor, communityId, userId }, { tx }) {
  if (!(await Community.lockForShare(communityId, { tx }))) {
    throw applicationError('NOT_FOUND', 'Community not found');
  }
  const activeHeadIds = await CommunityMember.lockActiveHeads({ communityId }, { tx });
  const target = await CommunityMember.findMember({ communityId, userId }, { tx, lock: 'update' });
  if (!target) throw applicationError('NOT_FOUND', 'Member not found');
  return {
    activeHeadIds,
    target,
    canManageMembers: isAdmin(actor) || activeHeadIds.includes(actorId(actor)),
    isSelf: userId === actorId(actor)
  };
}

function assertKeepsAHead({ actor, activeHeadIds, userId }) {
  if (isAdmin(actor)) return;
  if (activeHeadIds.filter((headId) => headId !== userId).length === 0) {
    throw applicationError('CONFLICT', 'A community must keep at least one head');
  }
}

function isOnlyHidingSelf(updates, hasMemberAgreed) {
  const keys = Object.keys(updates);
  return keys.length === 1 && updates.showOnGlocal === false && !hasMemberAgreed;
}

async function updateMember({ actor, communityId, userId, updates, hasMemberAgreed }, context) {
  return withTransaction(async (tx) => {
    const { activeHeadIds, target, canManageMembers, isSelf } = await lockMemberChange(
      { actor, communityId, userId },
      { tx }
    );
    if (!canManageMembers && !(isSelf && isOnlyHidingSelf(updates, hasMemberAgreed))) {
      throw applicationError('FORBIDDEN', 'Only a head of this community can change its members');
    }
    const stored = { ...updates };
    if (updates.showOnGlocal === true) {
      // P8: a head or admin confirms the member agreed; the server records who and when.
      if (hasMemberAgreed !== true) {
        throw applicationError(
          'VALIDATION',
          'Showing a member on Glocal requires memberAgreed: true'
        );
      }
      stored.glocalConsentBy = actorId(actor);
      stored.glocalConsentAt = new Date();
    }
    if (target.role === 'head' && updates.role === 'member') {
      assertKeepsAHead({ actor, activeHeadIds, userId });
    }
    await CommunityMember.updateByKey({ communityId, userId, updates: stored }, { tx });
    const member = await CommunityMember.findMember({ communityId, userId }, { tx });
    return isAdmin(actor) ? member : withoutEmail(member);
  }, context);
}

async function removeMember({ actor, communityId, userId }, context) {
  return withTransaction(async (tx) => {
    const { activeHeadIds, target, canManageMembers, isSelf } = await lockMemberChange(
      { actor, communityId, userId },
      { tx }
    );
    if (!canManageMembers && !isSelf) {
      throw applicationError('FORBIDDEN', 'Only a head of this community can remove its members');
    }
    if (target.role === 'head') assertKeepsAHead({ actor, activeHeadIds, userId });
    await CommunityMember.deleteByKey({ communityId, userId }, { tx });
  }, context);
}

module.exports = {
  listCommunities,
  listAllCommunities,
  getCommunityBySlug,
  listMyCommunities,
  createCommunity,
  updateCommunity,
  listMembers,
  addMember,
  updateMember,
  removeMember
};
