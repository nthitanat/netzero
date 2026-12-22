const config = require('../config/env');
const Product = require('../models/Product');
const ProductImage = require('../models/ProductImage');
const ProductGlocalListing = require('../models/ProductGlocalListing');
const {
  assertCanManageProduct,
  assertCanUseCommunity,
  getCommunityRole,
  isAdmin
} = require('./CommunityAccessService');
const imageStorage = require('../adapters/productImageStorage');
const { recordImageRetirement } = require('./ImageRetirementService');
const { withProductDatabaseWork } = require('../config/productDatabaseWork');
const { applicationError } = require('../errors/applicationError');

const DEFAULT_PAGE_SIZE = config.pagination.defaultPageSize;
const MAX_PAGE_SIZE = config.pagination.maxPageSize;
const MAX_CATEGORIES = 100;

function actorId(actor) {
  return actor.userId ?? actor.id;
}

function pageOptions({ limit, offset } = {}) {
  return {
    limit: Math.min(limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
    offset: offset ?? 0
  };
}

async function requireProduct(productId, context) {
  const product = await Product.findById(productId, context);
  if (!product) throw applicationError('NOT_FOUND', 'Product not found');
  return product;
}

async function listProducts({ filters = {} }, context) {
  return withProductDatabaseWork(
    {
      kind: 'read',
      async operation(tx) {
        return attachImages(
          await Product.findAll({ ...filters, ...pageOptions(filters) }, { tx }),
          { tx }
        );
      }
    },
    context
  );
}

async function getProductById({ productId }, context) {
  return withProductDatabaseWork(
    {
      kind: 'read',
      async operation(tx) {
        return attachOne(await requireProduct(productId, { tx }), { tx });
      }
    },
    context
  );
}

async function attachImages(products, { tx }) {
  if (!products.length) return products;
  const rows = await ProductImage.findFixedRolesForProducts(
    { productIds: products.map((product) => product.productId) },
    { tx }
  );
  const byProduct = new Map();
  for (const row of rows) {
    if (!byProduct.has(row.productId)) byProduct.set(row.productId, []);
    byProduct.get(row.productId).push(row);
  }
  return products.map((product) => ({
    ...product,
    images: byProduct.get(product.productId) || []
  }));
}

async function attachOne(product, { tx }) {
  return (await attachImages([product], { tx }))[0];
}

async function createProduct({ actor, data }, context) {
  return withProductDatabaseWork(
    {
      kind: 'write',
      async operation(tx) {
        if (data.communityId !== undefined && data.communityId !== null) {
          await assertCanUseCommunity(
            { actor, communityId: data.communityId, requiredRole: 'member' },
            { tx }
          );
        }
        const productId = await Product.insert({ ...data, ownerId: actorId(actor) }, { tx });
        return attachOne(await requireProduct(productId, { tx }), { tx });
      }
    },
    context
  );
}

async function lockProductForWrite({ productId, actor }, { tx }) {
  if (!(await Product.lockById(productId, { tx }))) {
    throw applicationError('NOT_FOUND', 'Product not found');
  }
  const product = await requireProduct(productId, { tx });
  await assertCanManageProduct({ actor, product }, { tx, lock: 'share' });
  return product;
}

// The stored values overlaid with the update must satisfy the price-on-request rule.
function assertPriceRule({ current, updates }) {
  if (
    updates.priceOnRequest === undefined &&
    updates.price === undefined &&
    updates.type === undefined
  ) {
    return;
  }
  const merged = { ...current, ...updates };
  const price = Number(merged.price);
  if (merged.type === 'willing' && merged.priceOnRequest) {
    throw applicationError('VALIDATION', 'A free (willing) product cannot be price on request');
  }
  if (merged.priceOnRequest && price !== 0) {
    throw applicationError('VALIDATION', 'A product with price on request must have price 0');
  }
  if (
    current.priceOnRequest &&
    updates.priceOnRequest === false &&
    merged.type !== 'willing' &&
    !(price > 0)
  ) {
    throw applicationError(
      'VALIDATION',
      'A price above 0 is required when price on request is turned off'
    );
  }
}

async function updateProduct({ actor, productId, updates }, context) {
  return withProductDatabaseWork(
    {
      kind: 'write',
      async operation(tx) {
        const current = await lockProductForWrite({ productId, actor }, { tx });
        assertPriceRule({ current, updates });
        const isChangingCommunity =
          updates.communityId !== undefined && updates.communityId !== current.communityId;
        if (isChangingCommunity && updates.communityId !== null) {
          await assertCanUseCommunity(
            { actor, communityId: updates.communityId, requiredRole: 'member' },
            { tx }
          );
        }
        const nextUpdates = { ...updates };
        if (updates.stockQuantity !== undefined) {
          const assignedQuantity = current.stockQuantity - current.unassignedStockQuantity;
          const unassignedStockQuantity = updates.stockQuantity - assignedQuantity;
          if (unassignedStockQuantity < 0) {
            throw applicationError(
              'CONFLICT',
              'Stock quantity cannot be lower than assigned stock'
            );
          }
          nextUpdates.unassignedStockQuantity = unassignedStockQuantity;
        }
        if (
          !(await Product.updateById(
            { productId, ownerId: current.ownerId, updates: nextUpdates },
            { tx }
          ))
        ) {
          throw applicationError('NOT_FOUND', 'Product not found or access denied');
        }
        // P13: a product never stays published under a community whose head did not publish it.
        if (isChangingCommunity) await ProductGlocalListing.unpublishByProductId(productId, { tx });
        return attachOne(await requireProduct(productId, { tx }), { tx });
      }
    },
    context
  );
}

function recordRetirement({ productId, relativePath }, { tx }) {
  return recordImageRetirement(
    { resource: 'product', resourceId: productId, relativePath },
    { tx }
  );
}

async function deleteProduct({ actor, productId }, context) {
  return withProductDatabaseWork(
    {
      kind: 'write',
      async operation(tx) {
        const product = await lockProductForWrite({ productId, actor }, { tx });
        if (config.productImages.retirementEnabled) {
          const images = await ProductImage.findForProducts([productId], { tx });
          for (const { relativePath } of images)
            await recordRetirement({ productId, relativePath }, { tx });
        }
        const didDelete = await Product.deleteById({ productId, ownerId: product.ownerId }, { tx });
        if (!didDelete) throw applicationError('NOT_FOUND', 'Product not found or access denied');
      }
    },
    context
  );
}

// The products the caller may manage: every product for an admin (only an admin can pin a Glocal
// listing), otherwise the caller's own and those of the communities they head.
async function getMyProducts({ actor, filters = {} }, context) {
  const scope = isAdmin(actor) ? {} : { managedBy: actorId(actor) };
  return listProducts({ filters: { ...filters, ...scope } }, context);
}

async function searchProducts({ searchTerm, filters = {} }, context) {
  return listProducts({ filters: { ...filters, searchTerm } }, context);
}

async function getRecommendedProducts({ page }, context) {
  return listProducts({ filters: { ...page, isRecommended: true } }, context);
}

async function getProductsByType({ type, page }, context) {
  return listProducts({ filters: { ...page, type } }, context);
}

async function listProductFilterOptions({ type }, context) {
  return withProductDatabaseWork(
    {
      kind: 'read',
      async operation(tx) {
        const categories = await Product.findDistinctCategories(
          { type, limit: MAX_CATEGORIES + 1 },
          { tx }
        );
        return {
          categories: categories.slice(0, MAX_CATEGORIES),
          hasMoreCategories: categories.length > MAX_CATEGORIES,
          regions: []
        };
      }
    },
    context
  );
}

async function getProductImagePath({ productId, imageKind, imageId }, context) {
  const role = imageKind === 'images' ? 'gallery' : imageKind;
  const image = await withProductDatabaseWork(
    {
      kind: 'read',
      async operation(tx) {
        const indexed = await ProductImage.findOne({ productId, role, imageId }, { tx });
        if (!indexed && !config.productImages.readsEnabled) await requireProduct(productId, { tx });
        return indexed;
      }
    },
    context
  );
  if (image)
    return {
      filePath: imageStorage.resolveStoragePath(image.relativePath),
      mimetype: image.mimetype,
      version: image.version
    };
  if (!config.productImages.readsEnabled) {
    context?.signal?.throwIfAborted();
    const legacy = await imageStorage.findImage({ productId, imageKind, imageId });
    if (legacy) return legacy;
  }
  throw applicationError('NOT_FOUND', 'Product image file not found');
}

async function listProductImages({ productId }, context) {
  const images = await withProductDatabaseWork(
    {
      kind: 'read',
      async operation(tx) {
        await requireProduct(productId, { tx });
        return ProductImage.listGallery(productId, { tx });
      }
    },
    context
  );
  const responseImages = images.map((image) => ({
    imageId: image.imageId,
    filename: image.relativePath.split('/').at(-1),
    size: image.size,
    exists: true,
    lastModified: image.lastModified,
    displayPosition: image.displayPosition
  }));
  if (!config.productImages.readsEnabled) {
    context?.signal?.throwIfAborted();
    const legacy = await imageStorage.listImages(productId);
    const indexed = new Set(responseImages.map((image) => image.imageId));
    responseImages.push(...legacy.filter((image) => !indexed.has(image.imageId)));
    responseImages.sort(
      (left, right) =>
        (left.displayPosition ?? left.imageId) - (right.displayPosition ?? right.imageId)
    );
  }
  return responseImages;
}

async function authorizeProductImageUpload({ actor, productId }, context) {
  if (!config.productImages.uploadsEnabled) {
    throw applicationError(
      'EXTERNAL',
      'Product image uploads are paused for image metadata migration'
    );
  }
  await withProductDatabaseWork(
    {
      kind: 'read',
      async operation(tx) {
        const product = await requireProduct(productId, { tx });
        await assertCanManageProduct({ actor, product }, { tx });
      }
    },
    context
  );
}

async function uploadProductImages({ actor, productId, files, imageKind }, context) {
  const uploadedFiles = [];
  try {
    await authorizeProductImageUpload({ actor, productId }, context);
    if (!files.length) {
      throw applicationError(
        'VALIDATION',
        imageKind === 'images' ? 'No files uploaded' : 'No file uploaded'
      );
    }
    const imageIds =
      imageKind === 'images'
        ? await withProductDatabaseWork(
            {
              kind: 'write',
              async operation(tx) {
                await lockProductForWrite({ productId, actor }, { tx });
                return ProductImage.reserveGalleryNumbers(productId, files.length, { tx });
              }
            },
            context
          )
        : [];
    if (imageKind === 'images' && !imageIds)
      throw applicationError('NOT_FOUND', 'Product not found');
    for (const [position, file] of files.entries()) {
      context?.signal?.throwIfAborted();
      const uploadedFile = await imageStorage.commitUpload({
        file,
        productId,
        imageKind,
        ...(imageKind === 'images' && { imageId: imageIds[position] })
      });
      uploadedFiles.push(uploadedFile);
    }
    await withProductDatabaseWork(
      {
        kind: 'write',
        async operation(tx) {
          await lockProductForWrite({ productId, actor }, { tx });
          if (imageKind === 'images') {
            await ProductImage.insertGallery(
              uploadedFiles.map((file) => ({
                productId,
                imageId: file.index,
                displayPosition: file.index,
                relativePath: file.storagePath,
                mimetype: file.mimetype,
                size: file.size,
                fileModifiedMs: file.fileModifiedMs
              })),
              { tx }
            );
          } else {
            const file = uploadedFiles[0];
            const previousPath = await ProductImage.replaceFixed(
              {
                productId,
                role: imageKind,
                relativePath: file.storagePath,
                mimetype: file.mimetype,
                size: file.size,
                fileModifiedMs: file.fileModifiedMs
              },
              { tx }
            );
            if (previousPath && config.productImages.retirementEnabled) {
              await recordRetirement({ productId, relativePath: previousPath }, { tx });
            }
          }
          // The stored version, read in this transaction, versions the URLs in the response.
          const stored =
            imageKind === 'images'
              ? new Map(
                  (await ProductImage.listGallery(productId, { tx })).map((row) => [
                    row.imageId,
                    row
                  ])
                )
              : null;
          for (const file of uploadedFiles) {
            const row =
              imageKind === 'images'
                ? stored.get(file.index)
                : await ProductImage.findOne({ productId, role: imageKind }, { tx });
            file.version = row?.version;
          }
        }
      },
      context
    );
    return uploadedFiles;
  } catch (error) {
    if (!error.commitOutcomeUnknown) {
      await Promise.allSettled(
        uploadedFiles.map((file) => imageStorage.discardStoredImage(file.storagePath))
      ).then((results) => {
        if (results.some((result) => result.status === 'rejected')) {
          console.error('Unable to discard unreferenced product images', {
            requestId: context?.requestId
          });
        }
      });
    }
    await imageStorage.discardUploads(files).catch(() => {
      console.error('Unable to discard staged product images', { requestId: context?.requestId });
    });
    if (error.code === 'INVALID_IMAGE') {
      throw applicationError('VALIDATION', error.message);
    }
    throw error;
  }
}

// P5: only a head of the product's community, or an admin, edits and publishes its listing.
async function assertCanEditGlocalListing({ actor, product }, context) {
  if (actor.role === 'admin') return;
  if (
    product.communityId !== null &&
    product.communityId !== undefined &&
    (await getCommunityRole({ actor, communityId: product.communityId }, context)) === 'head'
  ) {
    return;
  }
  throw applicationError(
    'FORBIDDEN',
    "Only a head of the product's community or an admin can edit its Glocal listing"
  );
}

// Only an admin changes the pin; an omitted pin keeps the stored one (false for a new listing).
function resolveGlocalPin({ actor, requested, stored }) {
  const storedPin = stored?.isPinned ?? false;
  if (requested === undefined) return storedPin;
  if (actor.role !== 'admin' && requested !== storedPin) {
    throw applicationError('FORBIDDEN', 'Only an admin can pin a product on Glocal');
  }
  return requested;
}

async function getProductGlocalListing({ actor, productId }, context) {
  return withProductDatabaseWork(
    {
      kind: 'read',
      async operation(tx) {
        const product = await requireProduct(productId, { tx });
        await assertCanEditGlocalListing({ actor, product }, { tx });
        return ProductGlocalListing.findByProductId(productId, { tx });
      }
    },
    context
  );
}

async function saveProductGlocalListing({ actor, productId, listing }, context) {
  return withProductDatabaseWork(
    {
      kind: 'write',
      async operation(tx) {
        if (!(await Product.lockById(productId, { tx }))) {
          throw applicationError('NOT_FOUND', 'Product not found');
        }
        const product = await requireProduct(productId, { tx });
        await assertCanEditGlocalListing({ actor, product }, { tx, lock: 'share' });
        const stored = await ProductGlocalListing.findByProductId(productId, { tx });
        const isPinned = resolveGlocalPin({ actor, requested: listing.isPinned, stored });
        await ProductGlocalListing.upsert({ productId, listing: { ...listing, isPinned } }, { tx });
        return ProductGlocalListing.findByProductId(productId, { tx });
      }
    },
    context
  );
}

module.exports = {
  listProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
  getMyProducts,
  searchProducts,
  getRecommendedProducts,
  getProductsByType,
  listProductFilterOptions,
  getProductImagePath,
  listProductImages,
  authorizeProductImageUpload,
  uploadProductImages,
  getProductGlocalListing,
  saveProductGlocalListing
};
