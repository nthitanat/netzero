const config = require('../config/env');
const Community = require('../models/Community');
const CommunityMember = require('../models/CommunityMember');
const CommunityImage = require('../models/CommunityImage');
const User = require('../models/User');
const imageStorage = require('../adapters/communityImageStorage');
const { recordImageRetirement } = require('./ImageRetirementService');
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

// Heads never see an account's email (O3); only an admin does.
function presentMember(member, actor) {
  return isAdmin(actor) ? member : withoutEmail(member);
}

const TEXT_FIELDS = Object.freeze([
  'displayNameTh',
  'displayNameEn',
  'titleTh',
  'titleEn',
  'occupationTh',
  'occupationEn'
]);

// A blank text is no text: the database CHECK counts '' as a name, so store null instead.
function cleanProfileText(fields) {
  const cleaned = { ...fields };
  for (const name of TEXT_FIELDS) {
    if (typeof cleaned[name] === 'string') cleaned[name] = cleaned[name].trim() || null;
  }
  return cleaned;
}

function hasDisplayName(fields) {
  return Boolean(fields.displayNameTh || fields.displayNameEn);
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
        throw applicationError('CONFLICT', 'Community slug already exists', {
          cause: error
        });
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
  return members.map((member) => presentMember(member, actor));
}

async function addMember({ actor, communityId, data }, context) {
  return withTransaction(async (tx) => {
    await assertCanUseCommunity({ actor, communityId, requiredRole: 'head' }, { tx });
    const memberId = data.profile
      ? await insertProfileMember({ actor, communityId, profile: data.profile }, { tx })
      : await insertAccountMember({ actor, communityId, data }, { tx });
    return presentMember(
      await CommunityMember.findMemberById({ communityId, memberId }, { tx }),
      actor
    );
  }, context);
}

async function insertAccountMember({ actor, communityId, data }, { tx }) {
  const account = await User.findByEmail(data.email, { tx });
  if (!account || !account.isActive) throw applicationError('NOT_FOUND', 'Account not found');
  try {
    return await CommunityMember.insertAccount(
      {
        communityId,
        userId: account.userId,
        role: data.role,
        addedBy: actorId(actor)
      },
      { tx }
    );
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      throw applicationError('CONFLICT', 'Already a member', { cause: error });
    }
    throw error;
  }
}

// A person with no account: never a head, and the database needs a display name for the row.
async function insertProfileMember({ actor, communityId, profile }, { tx }) {
  const { role, ...fields } = cleanProfileText(profile);
  if (role !== undefined && role !== 'member') {
    throw applicationError('VALIDATION', 'A member without an account cannot be a head');
  }
  if (!hasDisplayName(fields)) {
    throw applicationError('VALIDATION', 'A member without an account needs a display name');
  }
  return CommunityMember.insertProfile(
    { communityId, profile: fields, addedBy: actorId(actor) },
    { tx }
  );
}

// Every member change locks the community, then its head rows in user order, then the target
// row. One lock order for all changes keeps concurrent demotions from deadlocking.
async function lockMemberChange({ actor, communityId, memberId }, { tx }) {
  const community = await Community.lockForShare(communityId, { tx });
  if (!community) throw applicationError('NOT_FOUND', 'Community not found');
  const activeHeadIds = await CommunityMember.lockActiveHeads({ communityId }, { tx });
  const target = await CommunityMember.findMemberById(
    { communityId, memberId },
    { tx, lock: 'update' }
  );
  if (!target) throw applicationError('NOT_FOUND', 'Member not found');
  return {
    community,
    activeHeadIds,
    target,
    canManageMembers: isAdmin(actor) || activeHeadIds.includes(actorId(actor)),
    // A row without an account is nobody's own row.
    isSelf: target.userId !== null && target.userId === actorId(actor)
  };
}

function assertKeepsAHead({ actor, activeHeadIds, target }) {
  if (isAdmin(actor)) return;
  if (activeHeadIds.filter((headId) => headId !== target.userId).length === 0) {
    throw applicationError('CONFLICT', 'A community must keep at least one head');
  }
}

// An archived community is read-only for its heads. An admin, and a member leaving or hiding
// themselves, still can: neither is a head managing the page.
function assertWritable({ community }) {
  if (community.status !== 'active') {
    throw applicationError('CONFLICT', 'Community is archived');
  }
}

function isOnlyHidingSelf(updates, hasMemberAgreed) {
  const keys = Object.keys(updates);
  return keys.length === 1 && updates.showOnGlocal === false && !hasMemberAgreed;
}

// Removes a person image row that nothing references any more, and queues its file for removal.
// Call after the member row stops pointing at it (the foreign key refuses otherwise).
async function removePhotoRow({ communityId, imageId }, { tx }) {
  const image = await CommunityImage.findById({ communityId, imageId }, { tx, lock: 'update' });
  if (!image) return;
  await CommunityImage.deleteById({ communityId, imageId }, { tx });
  if (config.communityImages.retirementEnabled) {
    await recordImageRetirement(
      {
        resource: 'community',
        resourceId: communityId,
        relativePath: image.relativePath
      },
      { tx }
    );
  }
}

async function updateMember({ actor, communityId, memberId, updates, hasMemberAgreed }, context) {
  return withTransaction(async (tx) => {
    const { community, activeHeadIds, target, canManageMembers, isSelf } = await lockMemberChange(
      { actor, communityId, memberId },
      { tx }
    );
    const isSelfHide = isSelf && isOnlyHidingSelf(updates, hasMemberAgreed);
    if (!canManageMembers && !isSelfHide) {
      throw applicationError('FORBIDDEN', 'Only a head of this community can change its members');
    }
    if (!isAdmin(actor) && !isSelfHide) assertWritable({ community });
    const stored = cleanProfileText(updates);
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
    if (target.userId === null) {
      if (stored.role === 'head') {
        throw applicationError('CONFLICT', 'A head needs a NetZero account: link one first');
      }
      if (!hasDisplayName({ ...target, ...stored })) {
        throw applicationError('VALIDATION', 'A member without an account needs a display name');
      }
    }
    if (target.role === 'head' && stored.role === 'member') {
      assertKeepsAHead({ actor, activeHeadIds, target });
    }
    await CommunityMember.updateById({ communityId, memberId, updates: stored }, { tx });
    return presentMember(
      await CommunityMember.findMemberById({ communityId, memberId }, { tx }),
      actor
    );
  }, context);
}

async function removeMember({ actor, communityId, memberId }, context) {
  return withTransaction(async (tx) => {
    const { community, activeHeadIds, target, canManageMembers, isSelf } = await lockMemberChange(
      { actor, communityId, memberId },
      { tx }
    );
    if (!canManageMembers && !isSelf) {
      throw applicationError('FORBIDDEN', 'Only a head of this community can remove its members');
    }
    if (!isAdmin(actor) && !isSelf) assertWritable({ community });
    if (target.role === 'head') assertKeepsAHead({ actor, activeHeadIds, target });
    await deleteMemberRow(target, { tx });
  }, context);
}

async function deleteMemberRow(target, { tx }) {
  const { communityId, memberId } = target;
  await CommunityMember.deleteById({ communityId, memberId }, { tx });
  if (target.photoImageId) {
    await removePhotoRow({ communityId, imageId: target.photoImageId }, { tx });
  }
}

// U5: linking needs no acceptance by the account owner, as adding by email (O3) does not. The
// response never carries the account's email to a head.
async function linkMemberAccount({ actor, communityId, memberId, email }, context) {
  return withTransaction(async (tx) => {
    const { community, target, canManageMembers } = await lockMemberChange(
      { actor, communityId, memberId },
      { tx }
    );
    if (!canManageMembers) {
      throw applicationError('FORBIDDEN', 'Only a head of this community can link accounts');
    }
    assertWritable({ community });
    if (target.userId !== null) {
      throw applicationError('CONFLICT', 'This member already has an account');
    }
    const account = await User.findByEmail(email, { tx });
    if (!account || !account.isActive) throw applicationError('NOT_FOUND', 'Account not found');
    if (await CommunityMember.findMember({ communityId, userId: account.userId }, { tx })) {
      throw applicationError('CONFLICT', 'Already a member');
    }
    let didLink;
    try {
      didLink = await CommunityMember.linkAccount(
        { memberId, userId: account.userId, linkedBy: actorId(actor) },
        { tx }
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw applicationError('CONFLICT', 'Already a member', {
          cause: error
        });
      }
      throw error;
    }
    if (!didLink) throw applicationError('CONFLICT', 'This member already has an account');
    return presentMember(
      await CommunityMember.findMemberById({ communityId, memberId }, { tx }),
      actor
    );
  }, context);
}

// C17. The linked member leaving hides their profile and clears the consent, or deletes a row
// with no display name. An admin's unlink keeps the profile as it is and needs a display name,
// because the row would otherwise be nobody. Returns the row, or null when it was deleted.
async function unlinkMemberAccount({ actor, communityId, memberId }, context) {
  return withTransaction(async (tx) => {
    const { target, isSelf } = await lockMemberChange({ actor, communityId, memberId }, { tx });
    if (!isSelf && !isAdmin(actor)) {
      throw applicationError(
        'FORBIDDEN',
        'Only an admin or the linked member can unlink an account'
      );
    }
    if (target.userId === null) {
      throw applicationError('CONFLICT', 'This member has no linked account');
    }
    if (target.role === 'head') {
      throw applicationError('CONFLICT', 'Demote this head before unlinking their account');
    }
    if (isSelf && !hasDisplayName(target)) {
      await deleteMemberRow(target, { tx });
      return null;
    }
    if (!isSelf && !hasDisplayName(target)) {
      throw applicationError('CONFLICT', 'Add a display name before unlinking this account');
    }
    if (!(await CommunityMember.unlinkAccount(memberId, { tx }))) {
      throw applicationError('CONFLICT', 'This member has no linked account');
    }
    if (isSelf) {
      await CommunityMember.updateById(
        {
          communityId,
          memberId,
          updates: {
            showOnGlocal: false,
            glocalConsentBy: null,
            glocalConsentAt: null
          }
        },
        { tx }
      );
    }
    return presentMember(
      await CommunityMember.findMemberById({ communityId, memberId }, { tx }),
      actor
    );
  }, context);
}

// Admission runs before the upload parser stores anything: the switch, then the community, the
// actor's rights and the member. Rights come before the member lookup, so a stranger learns
// nothing about which member ids exist.
async function authorizeMemberPhotoUpload({ actor, communityId, memberId }) {
  if (!config.communityImages.uploadsEnabled) {
    throw applicationError('EXTERNAL', 'Community image uploads are paused');
  }
  const community = await Community.findById(communityId);
  if (!community) throw applicationError('NOT_FOUND', 'Community not found');
  if (!isAdmin(actor) && (await getCommunityRole({ actor, communityId })) !== 'head') {
    throw applicationError('FORBIDDEN', 'Only a head of this community can change member photos');
  }
  if (!isAdmin(actor)) assertWritable({ community });
  if (!(await CommunityMember.findMemberById({ communityId, memberId }))) {
    throw applicationError('NOT_FOUND', 'Member not found');
  }
}

async function uploadMemberPhoto({ actor, communityId, memberId, file }, context) {
  let stored;
  try {
    await authorizeMemberPhotoUpload({ actor, communityId, memberId });
    if (!file) throw applicationError('VALIDATION', 'No file uploaded');
    context?.signal?.throwIfAborted();
    stored = await imageStorage.commitUpload({
      file,
      communityId,
      role: 'person'
    });
    return await withTransaction(async (tx) => {
      const { community, target, canManageMembers } = await lockMemberChange(
        { actor, communityId, memberId },
        { tx }
      );
      if (!canManageMembers) {
        throw applicationError(
          'FORBIDDEN',
          'Only a head of this community can change member photos'
        );
      }
      if (!isAdmin(actor)) assertWritable({ community });
      const imageId = await CommunityImage.insert(
        {
          communityId,
          role: 'person',
          relativePath: stored.storagePath,
          mimetype: stored.mimetype,
          size: stored.size,
          width: stored.width,
          height: stored.height,
          uploadedBy: actorId(actor)
        },
        { tx }
      );
      await CommunityMember.updateById(
        { communityId, memberId, updates: { photoImageId: imageId } },
        { tx }
      );
      if (target.photoImageId) {
        await removePhotoRow({ communityId, imageId: target.photoImageId }, { tx });
      }
      return {
        // The stored version, read in this transaction, versions the URL in the response.
        image: await CommunityImage.findById({ communityId, imageId }, { tx }),
        member: presentMember(
          await CommunityMember.findMemberById({ communityId, memberId }, { tx }),
          actor
        ),
        file: stored
      };
    }, context);
  } catch (error) {
    if (stored && !error.commitOutcomeUnknown) {
      await imageStorage.discardStoredImage(stored.storagePath).catch(() => {
        console.error('Unable to discard an unreferenced member photo', {
          requestId: context?.requestId
        });
      });
    }
    if (file) {
      await imageStorage.discardUploads([file]).catch(() => {
        console.error('Unable to discard a staged member photo', {
          requestId: context?.requestId
        });
      });
    }
    if (error.code === 'INVALID_IMAGE') throw applicationError('VALIDATION', error.message);
    throw error;
  }
}

async function removeMemberPhoto({ actor, communityId, memberId }, context) {
  return withTransaction(async (tx) => {
    const { community, target, canManageMembers } = await lockMemberChange(
      { actor, communityId, memberId },
      { tx }
    );
    if (!canManageMembers) {
      throw applicationError('FORBIDDEN', 'Only a head of this community can change member photos');
    }
    if (!isAdmin(actor)) assertWritable({ community });
    if (!target.photoImageId) throw applicationError('NOT_FOUND', 'Member has no photo');
    await CommunityMember.updateById(
      { communityId, memberId, updates: { photoImageId: null } },
      { tx }
    );
    await removePhotoRow({ communityId, imageId: target.photoImageId }, { tx });
    return presentMember(
      await CommunityMember.findMemberById({ communityId, memberId }, { tx }),
      actor
    );
  }, context);
}

// C8: editors preview a member's photo whether or not the member is shown on Glocal. A head or
// an admin, and the linked member for their own photo; nobody else.
async function getMemberPhotoForEditor({ actor, communityId, memberId }) {
  if (!(await Community.findById(communityId))) {
    throw applicationError('NOT_FOUND', 'Community not found');
  }
  const isManager = isAdmin(actor) || (await getCommunityRole({ actor, communityId })) === 'head';
  const member = await CommunityMember.findMemberById({
    communityId,
    memberId
  });
  const isOwn = member !== null && member.userId !== null && member.userId === actorId(actor);
  if (!isManager && !isOwn) {
    throw applicationError('FORBIDDEN', 'Only a head of this community can see this photo');
  }
  if (!member?.photoImageId) throw applicationError('NOT_FOUND', 'Member has no photo');
  const image = await CommunityImage.findById({
    communityId,
    imageId: member.photoImageId
  });
  if (!image) throw applicationError('NOT_FOUND', 'Member has no photo');
  return {
    filePath: imageStorage.resolveStoragePath(image.relativePath),
    mimetype: image.mimetype,
    version: image.version
  };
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
  removeMember,
  linkMemberAccount,
  unlinkMemberAccount,
  authorizeMemberPhotoUpload,
  uploadMemberPhoto,
  removeMemberPhoto,
  getMemberPhotoForEditor
};
