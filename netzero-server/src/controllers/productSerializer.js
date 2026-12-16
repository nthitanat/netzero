const config = require('../config/env');

function productImageUrl({ productId, imageKind, imageId }) {
  const imagePath = imageKind === 'images' ? `images/${imageId}` : imageKind;
  return `${config.publicApiBase}/products/${productId}/${imagePath}`;
}

function serializeGlocalListing(listing) {
  if (!listing) return null;
  return {
    productId: listing.productId,
    isPublished: listing.isPublished,
    isPinned: listing.isPinned,
    titleEn: listing.titleEn,
    descriptionEn: listing.descriptionEn,
    category: listing.glocalCategory,
    unit: listing.unit,
    priceOnRequest: listing.isPriceOnRequest,
    priceNote: { th: listing.priceNoteTh, en: listing.priceNoteEn },
    materials: { th: listing.materialsTh, en: listing.materialsEn },
    certifications: listing.certifications
  };
}

module.exports = { productImageUrl, serializeGlocalListing };
