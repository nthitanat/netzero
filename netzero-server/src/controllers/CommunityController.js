const CommunityService = require('../services/CommunityService');
const { sendSuccess } = require('../middleware/response');
const { setPublicCatalogCache } = require('../middleware/cacheControl');
const { sendImage } = require('../middleware/imageResponse');
const { serializeCommunity, serializeManagedMember } = require('./communitySerializer');
const { imageUrl } = require('./imageSerializer');

function mapCommunityInput(body) {
  const fields = ['slug', 'nameTh', 'nameEn', 'type', 'region', 'province', 'status'];
  return Object.fromEntries(
    fields.filter((name) => body[name] !== undefined).map((name) => [name, body[name]])
  );
}

// The member fields a head or admin sets, in the API's shape (bilingual objects) and the
// service's (a Thai and an English field each). Only what the body carries is returned.
function mapMemberFields(body) {
  const fields = {};
  for (const name of ['expertise', 'isLeader', 'cuAlumni', 'cuDetails', 'displayOrder']) {
    if (body[name] !== undefined) fields[name] = body[name];
  }
  for (const [key, prefix] of [
    ['displayName', 'displayName'],
    ['title', 'title'],
    ['occupation', 'occupation']
  ]) {
    if (body[key]?.th !== undefined) fields[`${prefix}Th`] = body[key].th;
    if (body[key]?.en !== undefined) fields[`${prefix}En`] = body[key].en;
  }
  return fields;
}

function mapMemberUpdates(body) {
  const updates = mapMemberFields(body);
  for (const name of ['role', 'showOnGlocal']) {
    if (body[name] !== undefined) updates[name] = body[name];
  }
  return updates;
}

async function listCommunities(req, res) {
  const communities = await CommunityService.listCommunities({ page: req.validated.query });
  setPublicCatalogCache(res);
  return sendSuccess(res, {
    message: 'Communities retrieved successfully',
    data: communities.map(serializeCommunity),
    count: communities.length
  });
}

async function listAllCommunities(req, res) {
  const communities = await CommunityService.listAllCommunities({ page: req.validated.query });
  return sendSuccess(res, {
    message: 'All communities retrieved successfully',
    data: communities.map(serializeCommunity),
    count: communities.length
  });
}

async function getCommunityBySlug(req, res) {
  const community = await CommunityService.getCommunityBySlug({ slug: req.validated.params.slug });
  setPublicCatalogCache(res);
  return sendSuccess(res, {
    message: 'Community retrieved successfully',
    data: serializeCommunity(community)
  });
}

async function listMyCommunities(req, res) {
  const memberships = await CommunityService.listMyCommunities({ actor: req.user });
  return sendSuccess(res, {
    message: 'Community memberships retrieved successfully',
    data: memberships.map(({ community, role, memberId, showOnGlocal }) => ({
      community: serializeCommunity(community),
      role,
      memberId,
      showOnGlocal
    })),
    count: memberships.length
  });
}

async function createCommunity(req, res) {
  const community = await CommunityService.createCommunity(
    { actor: req.user, data: mapCommunityInput(req.validated.body) },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Community created successfully',
    data: serializeCommunity(community),
    statusCode: 201
  });
}

async function updateCommunity(req, res) {
  const community = await CommunityService.updateCommunity(
    {
      actor: req.user,
      communityId: req.validated.params.communityId,
      updates: mapCommunityInput(req.validated.body)
    },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Community updated successfully',
    data: serializeCommunity(community)
  });
}

async function listMembers(req, res) {
  const members = await CommunityService.listMembers({
    actor: req.user,
    communityId: req.validated.params.communityId
  });
  return sendSuccess(res, {
    message: 'Community members retrieved successfully',
    data: members.map(serializeManagedMember),
    count: members.length
  });
}

async function addMember(req, res) {
  const member = await CommunityService.addMember(
    {
      actor: req.user,
      communityId: req.validated.params.communityId,
      data:
        req.validated.body.email !== undefined
          ? { email: req.validated.body.email, role: req.validated.body.role }
          : { profile: mapMemberFields(req.validated.body) }
    },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Community member added successfully',
    data: serializeManagedMember(member),
    statusCode: 201
  });
}

async function updateMember(req, res) {
  const member = await CommunityService.updateMember(
    {
      actor: req.user,
      communityId: req.validated.params.communityId,
      memberId: req.validated.params.memberId,
      updates: mapMemberUpdates(req.validated.body),
      hasMemberAgreed: req.validated.body.memberAgreed
    },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Community member updated successfully',
    data: serializeManagedMember(member)
  });
}

async function removeMember(req, res) {
  await CommunityService.removeMember(
    {
      actor: req.user,
      communityId: req.validated.params.communityId,
      memberId: req.validated.params.memberId
    },
    req.executionContext
  );
  return sendSuccess(res, { message: 'Community member removed successfully' });
}

function memberInput(req) {
  const { communityId, memberId } = req.validated.params;
  return { actor: req.user, communityId, memberId };
}

async function linkMemberAccount(req, res) {
  const member = await CommunityService.linkMemberAccount(
    { ...memberInput(req), email: req.validated.body.email },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Account linked to community member successfully',
    data: serializeManagedMember(member)
  });
}

// A row with no display name is deleted when its own account unlinks: the answer is then null.
async function unlinkMemberAccount(req, res) {
  const member = await CommunityService.unlinkMemberAccount(memberInput(req), req.executionContext);
  return sendSuccess(res, {
    message: member
      ? 'Account unlinked from community member successfully'
      : 'Account unlinked and community member removed successfully',
    data: member ? serializeManagedMember(member) : null
  });
}

async function admitMemberPhotoUpload(req, res, next) {
  await CommunityService.authorizeMemberPhotoUpload(memberInput(req), req.executionContext);
  return next();
}

async function uploadMemberPhoto(req, res) {
  const { communityId, memberId } = req.validated.params;
  const { member, image, file } = await CommunityService.uploadMemberPhoto(
    { ...memberInput(req), file: req.file },
    req.executionContext
  );
  return sendSuccess(res, {
    message: 'Member photo uploaded successfully',
    data: {
      memberId,
      filename: file.filename,
      url: imageUrl({
        path: `/communities/${communityId}/images/${image.imageId}`,
        version: image.version
      }),
      version: image.version,
      size: file.size,
      mimetype: file.mimetype,
      member: serializeManagedMember(member)
    }
  });
}

async function removeMemberPhoto(req, res) {
  const member = await CommunityService.removeMemberPhoto(memberInput(req), req.executionContext);
  return sendSuccess(res, {
    message: 'Member photo removed successfully',
    data: serializeManagedMember(member)
  });
}

// The signed-in preview shows the photo whether or not the member is shown on Glocal, so it is
// never cached by a shared cache (C8).
async function getMemberPhoto(req, res, next) {
  const image = await CommunityService.getMemberPhotoForEditor(
    memberInput(req),
    req.executionContext
  );
  return sendImage(res, next, {
    image,
    missingMessage: 'Member photo not found',
    cacheControl: 'no-store'
  });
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
  admitMemberPhotoUpload,
  uploadMemberPhoto,
  removeMemberPhoto,
  getMemberPhoto
};
