const { imageUrl } = require('./imageSerializer');

function productImageUrl({ productId, imageKind, imageId, version }) {
  const imagePath = imageKind === 'images' ? `images/${imageId}` : imageKind;
  return imageUrl({ path: `/products/${productId}/${imagePath}`, version });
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
