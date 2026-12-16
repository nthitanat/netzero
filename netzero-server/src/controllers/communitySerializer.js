function serializeCommunityRef(community) {
  if (!community) return null;
  return {
    id: community.communityId,
    slug: community.slug,
    name_th: community.nameTh,
    name_en: community.nameEn
  };
}

module.exports = { serializeCommunityRef };
