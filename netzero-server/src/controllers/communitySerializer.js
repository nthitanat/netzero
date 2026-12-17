const { imageUrl } = require('./imageSerializer');

function serializeCommunityRef(community) {
  if (!community) return null;
  return {
    id: community.communityId,
    slug: community.slug,
    name_th: community.nameTh,
    name_en: community.nameEn
  };
}

function fullName(member) {
  return [member.firstName, member.lastName].filter(Boolean).join(' ');
}

// The NetZero URL of a member's photo: the versioned image URL, or null without a photo. A
// hidden member's photo does not load from it (C8); editors preview through the member route.
function memberPhoto(member) {
  if (!member.photoImageId) return null;
  const version = member.photoVersion ?? undefined;
  return {
    url: imageUrl({
      path: `/communities/${member.communityId}/images/${member.photoImageId}`,
      version
    }),
    version: version ?? null
  };
}

// The name on public pages (NetZero's and Glocal's): the display names a head or admin entered,
// each language falling back to the other. The account's own name is used only for a row with no
// display name in either language, and only when the member's agreement to be shown is recorded
// (P8); the model leaves such a row out without it.
function publicDisplayName(member) {
  const th = member.displayNameTh || member.displayNameEn;
  if (th) return { th, en: member.displayNameEn || member.displayNameTh };
  const account = member.glocalConsentAt ? fullName(member) : '';
  return { th: account, en: account };
}

function serializePublicMember(member) {
  return {
    displayName: publicDisplayName(member),
    title: { th: member.titleTh ?? null, en: member.titleEn ?? null },
    expertise: member.expertise ?? [],
    photoUrl: memberPhoto(member)?.url ?? null,
    role: member.role
  };
}

// What a head or admin edits: the stored values as they are, never the public fallbacks.
function serializeManagedMember(member) {
  return {
    memberId: member.memberId,
    userId: member.userId,
    hasAccount: member.userId !== null && member.userId !== undefined,
    firstName: member.firstName,
    lastName: member.lastName,
    ...(member.email !== undefined && { email: member.email }),
    displayName: { th: member.displayNameTh ?? null, en: member.displayNameEn ?? null },
    title: { th: member.titleTh ?? null, en: member.titleEn ?? null },
    occupation: { th: member.occupationTh ?? null, en: member.occupationEn ?? null },
    expertise: member.expertise ?? [],
    cuAlumni: member.cuAlumni ?? null,
    cuDetails: member.cuDetails ?? null,
    photo: memberPhoto(member),
    role: member.role,
    isLeader: Boolean(member.isLeader),
    showOnGlocal: member.showOnGlocal,
    displayOrder: member.displayOrder,
    joinedAt: member.joinedAt,
    linkedAt: member.linkedAt ?? null,
    glocalConsent:
      member.glocalConsentBy || member.glocalConsentAt
        ? { confirmedBy: member.glocalConsentBy ?? null, confirmedAt: member.glocalConsentAt }
        : null
  };
}

function serializeCommunity(community) {
  return {
    id: community.communityId,
    slug: community.slug,
    name: { th: community.nameTh, en: community.nameEn },
    type: community.type,
    region: community.region,
    province: community.province,
    status: community.status,
    ...(community.members && { members: community.members.map(serializePublicMember) }),
    ...(community.activeHeadCount !== undefined && { activeHeadCount: community.activeHeadCount })
  };
}

module.exports = {
  serializeCommunityRef,
  serializeCommunity,
  publicDisplayName,
  serializePublicMember,
  serializeManagedMember
};
