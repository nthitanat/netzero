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

function serializePublicMember(member) {
  return {
    displayName: {
      th: member.displayNameTh || fullName(member),
      en: member.displayNameEn || fullName(member)
    },
    title: { th: member.titleTh ?? null, en: member.titleEn ?? null },
    expertise: member.expertise ?? [],
    photoUrl: null, // member photos return with the profile image pipeline
    role: member.role
  };
}

function serializeManagedMember(member) {
  return {
    userId: member.userId,
    firstName: member.firstName,
    lastName: member.lastName,
    ...(member.email !== undefined && { email: member.email }),
    ...serializePublicMember(member),
    showOnGlocal: member.showOnGlocal,
    displayOrder: member.displayOrder,
    joinedAt: member.joinedAt,
    glocalConsent: member.glocalConsentBy
      ? { confirmedBy: member.glocalConsentBy, confirmedAt: member.glocalConsentAt }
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
  serializePublicMember,
  serializeManagedMember
};
