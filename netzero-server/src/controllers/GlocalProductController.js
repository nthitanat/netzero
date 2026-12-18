const GlocalProductService = require('../services/GlocalProductService');
const { sendSuccess } = require('../middleware/response');
const { setPublicCatalogCache } = require('../middleware/cacheControl');
const { productImageUrl } = require('./productSerializer');

const IMAGE_KINDS = Object.freeze({ cover: 'cover', thumbnail: 'thumbnail', gallery: 'images' });

function bilingual(th, en) {
  if (!th && !en) return null;
  return { th: th || en, en: en || th };
}

// The public Glocal catalog: no owner, account, address or stock-allocation fields.
// Facts and Thai text come from the product; the listing adds the English copy and the pin.
function serializeCatalogProduct({ product, listing, community, images }) {
  return {
    id: product.productId,
    community: community
      ? { slug: community.slug, name: { th: community.nameTh, en: community.nameEn } }
      : null,
    name: { th: product.title, en: listing.titleEn || product.title },
    description: {
      th: product.description ?? '',
      en: listing.descriptionEn || product.description || ''
    },
    category: product.category,
    price: {
      amount: product.priceOnRequest ? null : Number(product.price),
      currency: 'THB',
      note: bilingual(product.priceNoteTh, listing.priceNoteEn)
    },
    unit: listing.unitEn || product.unitTh || null,
    materials: bilingual(product.materialsTh, listing.materialsEn),
    certifications: product.certifications,
    images: images.map((image) =>
      productImageUrl({
        productId: product.productId,
        imageKind: IMAGE_KINDS[image.role],
        imageId: image.imageId,
        version: image.version
      })
    ),
    inStock: product.stockQuantity > 0,
    featured: product.isRecommended,
    isPinned: listing.isPinned,
    reservable: !product.priceOnRequest
  };
}

async function listCatalogProducts(req, res) {
  const query = req.validated.query;
  const rows = await GlocalProductService.listCatalogProducts(
    {
      filters: {
        communitySlug: query.communitySlug,
        category: query.category,
        isFeatured: query.featured,
        limit: query.limit,
        offset: query.offset
      }
    },
    req.executionContext
  );
  setPublicCatalogCache(res);
  return sendSuccess(res, {
    message: 'Glocal products retrieved successfully',
    data: rows.map(serializeCatalogProduct),
    count: rows.length
  });
}

async function getCatalogProduct(req, res) {
  const row = await GlocalProductService.getCatalogProduct(
    { productId: req.validated.params.id },
    req.executionContext
  );
  setPublicCatalogCache(res);
  return sendSuccess(res, {
    message: 'Glocal product retrieved successfully',
    data: serializeCatalogProduct(row)
  });
}

module.exports = { listCatalogProducts, getCatalogProduct };
