const CommunityService = require('../services/CommunityService');
const { sendSuccess } = require('../middleware/response');
const { setPublicCatalogCache } = require('../middleware/cacheControl');
const { serializeCommunity, serializeManagedMember } = require('./communitySerializer');

function mapCommunityInput(body) {
  const fields = ['slug', 'nameTh', 'nameEn', 'type', 'region', 'province', 'status'];
  return Object.fromEntries(
    fields.filter((name) => body[name] !== undefined).map((name) => [name, body[name]])
  );
}

function mapMemberUpdates(body) {
  const updates = {};
  for (const name of ['role', 'expertise', 'photoUrl', 'showOnGlocal', 'displayOrder']) {
    if (body[name] !== undefined) updates[name] = body[name];
  }
  if (body.displayName !== undefined) {
    if (body.displayName.th !== undefined) updates.displayNameTh = body.displayName.th;
    if (body.displayName.en !== undefined) updates.displayNameEn = body.displayName.en;
  }
  if (body.title !== undefined) {
    if (body.title.th !== undefined) updates.titleTh = body.title.th;
    if (body.title.en !== undefined) updates.titleEn = body.title.en;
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
    data: memberships.map(({ community, role }) => ({
      community: serializeCommunity(community),
      role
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
      data: { email: req.validated.body.email, role: req.validated.body.role }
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
      userId: req.validated.params.userId,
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
      userId: req.validated.params.userId
    },
    req.executionContext
  );
  return sendSuccess(res, { message: 'Community member removed successfully' });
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
