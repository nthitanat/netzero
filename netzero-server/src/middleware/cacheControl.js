function privateNoStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

// Public catalog reads: shared caches may keep a successful response for one minute (P20).
const PUBLIC_CATALOG_CACHE_CONTROL = 'public, max-age=60';

function setPublicCatalogCache(res) {
  res.set('Cache-Control', PUBLIC_CATALOG_CACHE_CONTROL);
}

module.exports = { privateNoStore, setPublicCatalogCache };
