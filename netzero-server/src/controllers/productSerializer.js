const config = require('../config/env');

function productImageUrl({ productId, imageKind, imageId }) {
  const imagePath = imageKind === 'images' ? `images/${imageId}` : imageKind;
  return `${config.publicApiBase}/products/${productId}/${imagePath}`;
}

function serializeCommunityRef(community) {
  if (!community) return null;
  return {
    id: community.communityId,
    slug: community.slug,
    name_th: community.nameTh,
    name_en: community.nameEn
  };
}

module.exports = { productImageUrl, serializeCommunityRef };
