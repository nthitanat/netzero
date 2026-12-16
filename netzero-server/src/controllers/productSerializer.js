const config = require('../config/env');

function productImageUrl({ productId, imageKind, imageId }) {
  const imagePath = imageKind === 'images' ? `images/${imageId}` : imageKind;
  return `${config.publicApiBase}/products/${productId}/${imagePath}`;
}

module.exports = { productImageUrl };
