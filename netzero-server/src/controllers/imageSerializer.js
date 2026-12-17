const config = require('../config/env');

// A public image URL. Rows from the metadata tables carry a version that changes when the
// image is replaced, so a cache never serves a stale image. Legacy images have none.
function imageUrl({ path, version }) {
  const url = `${config.publicApiBase}${path}`;
  return Number.isSafeInteger(version) && version > 0 ? `${url}?v=${version}` : url;
}

module.exports = { imageUrl };
