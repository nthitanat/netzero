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
    priceNoteEn: listing.priceNoteEn,
    unitEn: listing.unitEn,
    materialsEn: listing.materialsEn
  };
}

module.exports = { productImageUrl, serializeGlocalListing };
