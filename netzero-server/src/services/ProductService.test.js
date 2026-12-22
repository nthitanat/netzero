jest.mock('../models/Product', () => ({
  findById: jest.fn(),
  findAll: jest.fn(),
  insert: jest.fn(),
  lockById: jest.fn(),
  updateById: jest.fn(),
  deleteById: jest.fn()
}));
jest.mock('../models/ProductImage', () => ({
  findForProducts: jest.fn(),
  findFixedRolesForProducts: jest.fn(),
  findOne: jest.fn(),
  listGallery: jest.fn(),
  reserveGalleryNumbers: jest.fn(),
  insertGallery: jest.fn(),
  replaceFixed: jest.fn()
}));
jest.mock('../adapters/productImageStorage', () => ({
  commitUpload: jest.fn(),
  discardUploads: jest.fn(),
  discardStoredImage: jest.fn(),
  resolveStoragePath: jest.fn(),
  findImage: jest.fn()
}));
jest.mock('../config/database', () => ({
  withTransaction: jest.fn(),
  withDatabaseRead: jest.fn()
}));
jest.mock('../models/ImageRetirement', () => ({ enqueue: jest.fn() }));
jest.mock('../models/ProductGlocalListing', () => ({
  unpublishByProductId: jest.fn(),
  findByProductId: jest.fn(),
  upsert: jest.fn()
}));
jest.mock('./CommunityAccessService', () => {
  const actual = jest.requireActual('./CommunityAccessService');
  return {
    ...actual,
    assertCanManageProduct: jest.fn(actual.assertCanManageProduct),
    assertCanUseCommunity: jest.fn(),
    getCommunityRole: jest.fn()
  };
});

const Product = require('../models/Product');
const ProductImage = require('../models/ProductImage');
const imageStorage = require('../adapters/productImageStorage');
const retirement = require('../models/ImageRetirement');
const config = require('../config/env');
const { withTransaction, withDatabaseRead } = require('../config/database');
const ProductGlocalListing = require('../models/ProductGlocalListing');
const Access = require('./CommunityAccessService');
const Service = require('./ProductService');

const actor = { userId: 7, role: 'user' };
const product = {
  productId: 2,
  ownerId: 7,
  stockQuantity: 10,
  unassignedStockQuantity: 6
};
const tx = { execute: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  config.productImages.uploadsEnabled = true;
  config.productImages.readsEnabled = true;
  config.productImages.retirementEnabled = false;
  withTransaction.mockImplementation((operation) => operation(tx));
  withDatabaseRead.mockImplementation((operation) => operation(tx));
  Product.lockById.mockResolvedValue(true);
  Product.findById.mockResolvedValue(product);
  Product.updateById.mockResolvedValue(true);
  imageStorage.discardUploads.mockResolvedValue();
  imageStorage.discardStoredImage.mockResolvedValue();
  ProductImage.findForProducts.mockResolvedValue([]);
  ProductImage.findFixedRolesForProducts.mockResolvedValue([]);
  ProductImage.reserveGalleryNumbers.mockResolvedValue([3, 4]);
  Access.assertCanUseCommunity.mockResolvedValue({ communityId: 4, status: 'active' });
});

test('migration pause rejects uploads and removes staged files', async () => {
  config.productImages.uploadsEnabled = false;
  const files = [{ path: '/tmp/staged.png' }];
  await expect(
    Service.uploadProductImages({ actor, productId: 2, files, imageKind: 'thumbnail' })
  ).rejects.toMatchObject({ code: 'EXTERNAL', statusCode: 503 });
  expect(imageStorage.discardUploads).toHaveBeenCalledWith(files);
  expect(imageStorage.commitUpload).not.toHaveBeenCalled();
});

test('stock update preserves units assigned to events', async () => {
  await Service.updateProduct({ actor, productId: 2, updates: { stockQuantity: 8 } });
  expect(Product.updateById).toHaveBeenCalledWith(
    {
      productId: 2,
      ownerId: 7,
      updates: { stockQuantity: 8, unassignedStockQuantity: 4 }
    },
    { tx }
  );
});

test('stock cannot be reduced below assigned units', async () => {
  await expect(
    Service.updateProduct({
      actor,
      productId: 2,
      updates: { stockQuantity: 3 }
    })
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(Product.updateById).not.toHaveBeenCalled();
});

describe('price on request on update', () => {
  const stored = (overrides) => ({
    ...product,
    type: 'market',
    price: '0.00',
    priceOnRequest: true,
    ...overrides
  });

  test('turning price on request off needs a price above 0', async () => {
    Product.findById.mockResolvedValue(stored());
    await expect(
      Service.updateProduct({ actor, productId: 2, updates: { priceOnRequest: false } })
    ).rejects.toMatchObject({ code: 'VALIDATION', statusCode: 400 });
    await expect(
      Service.updateProduct({
        actor,
        productId: 2,
        updates: { priceOnRequest: false, price: 0 }
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(Product.updateById).not.toHaveBeenCalled();
  });

  test('turning it off with a price above 0 is saved', async () => {
    Product.findById.mockResolvedValue(stored());
    await Service.updateProduct({
      actor,
      productId: 2,
      updates: { priceOnRequest: false, price: 25 }
    });
    expect(Product.updateById).toHaveBeenCalledWith(
      expect.objectContaining({ updates: { priceOnRequest: false, price: 25 } }),
      { tx }
    );
  });

  test('a free willing product may leave price on request at 0', async () => {
    Product.findById.mockResolvedValue(stored({ type: 'willing' }));
    await Service.updateProduct({ actor, productId: 2, updates: { priceOnRequest: false } });
    expect(Product.updateById).toHaveBeenCalled();
  });

  test('type and price in the same request count', async () => {
    Product.findById.mockResolvedValue(stored());
    await Service.updateProduct({
      actor,
      productId: 2,
      updates: { priceOnRequest: false, type: 'willing' }
    });
    expect(Product.updateById).toHaveBeenCalledTimes(1);
  });

  test('turning price on request on needs price 0 in the merged result', async () => {
    Product.findById.mockResolvedValue(stored({ priceOnRequest: false, price: '40.00' }));
    await expect(
      Service.updateProduct({ actor, productId: 2, updates: { priceOnRequest: true } })
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    await Service.updateProduct({
      actor,
      productId: 2,
      updates: { priceOnRequest: true, price: 0 }
    });
    expect(Product.updateById).toHaveBeenCalledTimes(1);
  });

  test('a price on a price-on-request product must stay 0', async () => {
    Product.findById.mockResolvedValue(stored());
    await expect(
      Service.updateProduct({ actor, productId: 2, updates: { price: 10 } })
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  test('a free willing product cannot be price on request', async () => {
    Product.findById.mockResolvedValue(stored());
    await expect(
      Service.updateProduct({ actor, productId: 2, updates: { type: 'willing' } })
    ).rejects.toMatchObject({ code: 'VALIDATION', statusCode: 400 });
    Product.findById.mockResolvedValue(stored({ type: 'willing', priceOnRequest: false }));
    await expect(
      Service.updateProduct({ actor, productId: 2, updates: { priceOnRequest: true } })
    ).rejects.toMatchObject({ code: 'VALIDATION', statusCode: 400 });
    await expect(
      Service.updateProduct({
        actor,
        productId: 2,
        updates: { type: 'willing', priceOnRequest: true, price: 0 }
      })
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(Product.updateById).not.toHaveBeenCalled();
  });

  test('leaving willing for market keeps price on request', async () => {
    Product.findById.mockResolvedValue(stored({ type: 'willing', priceOnRequest: false }));
    await Service.updateProduct({
      actor,
      productId: 2,
      updates: { type: 'market', priceOnRequest: true }
    });
    expect(Product.updateById).toHaveBeenCalledTimes(1);
  });

  test('other updates keep today\'s rules', async () => {
    Product.findById.mockResolvedValue(stored({ priceOnRequest: false, price: '40.00' }));
    await Service.updateProduct({ actor, productId: 2, updates: { price: 0 } });
    expect(Product.updateById).toHaveBeenCalledTimes(1);
  });
});

test('upload by non-owner discards staged file', async () => {
  const files = [{ path: '/tmp/staged.png' }];
  await expect(
    Service.uploadProductImages({
      actor: { userId: 8, role: 'user' },
      productId: 2,
      files,
      imageKind: 'thumbnail'
    })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(imageStorage.discardUploads).toHaveBeenCalledWith(files);
  expect(imageStorage.commitUpload).not.toHaveBeenCalled();
});

test('partial image upload failure removes newly committed images', async () => {
  const files = [{ path: '/tmp/first.png' }, { path: '/tmp/second.png' }];
  imageStorage.commitUpload
    .mockResolvedValueOnce({ index: 3, storagePath: 'products/images/2/new.jpg' })
    .mockRejectedValueOnce(new Error('disk full'));
  await expect(
    Service.uploadProductImages({
      actor,
      productId: 2,
      files,
      imageKind: 'images'
    })
  ).rejects.toThrow('disk full');
  expect(imageStorage.discardStoredImage).toHaveBeenCalledWith('products/images/2/new.jpg');
  expect(imageStorage.discardUploads).toHaveBeenCalledWith(files);
});

test('list fetches fixed image roles in one batch', async () => {
  Product.findAll.mockResolvedValue([{ productId: 2 }, { productId: 3 }]);
  ProductImage.findFixedRolesForProducts.mockResolvedValue([{ productId: 2, role: 'thumbnail' }]);
  const products = await Service.listProducts({ filters: {} });
  expect(ProductImage.findFixedRolesForProducts).toHaveBeenCalledTimes(1);
  expect(ProductImage.findFixedRolesForProducts).toHaveBeenCalledWith(
    { productIds: [2, 3] },
    { tx }
  );
  expect(products.map((item) => item.images.length)).toEqual([1, 0]);
});

test('fixed replacement preserves the former file for in-flight readers', async () => {
  const file = { path: '/tmp/new.jpg' };
  imageStorage.commitUpload.mockResolvedValue({
    storagePath: 'products/thumbnail/2/new.jpg',
    size: 8,
    mimetype: 'image/jpeg'
  });
  ProductImage.replaceFixed.mockResolvedValue('products/thumbnail/2/old.png');
  await Service.uploadProductImages({ actor, productId: 2, files: [file], imageKind: 'thumbnail' });
  expect(ProductImage.replaceFixed).toHaveBeenCalledWith(
    expect.objectContaining({
      relativePath: 'products/thumbnail/2/new.jpg'
    }),
    { tx }
  );
  expect(imageStorage.discardStoredImage).not.toHaveBeenCalled();
});

test('database failure removes a newly written replacement, leaving old file', async () => {
  const file = { path: '/tmp/new.jpg' };
  imageStorage.commitUpload.mockResolvedValue({ storagePath: 'products/cover/2/new.jpg' });
  ProductImage.replaceFixed.mockRejectedValue(new Error('database failure'));
  await expect(
    Service.uploadProductImages({ actor, productId: 2, files: [file], imageKind: 'cover' })
  ).rejects.toThrow('database failure');
  expect(imageStorage.discardStoredImage).toHaveBeenCalledWith('products/cover/2/new.jpg');
  expect(imageStorage.discardStoredImage).toHaveBeenCalledTimes(1);
});

test('invalid image content returns a validation error and removes the staged upload', async () => {
  const files = [{ path: '/tmp/fake.jpg' }];
  imageStorage.commitUpload.mockRejectedValueOnce(
    Object.assign(new Error('Invalid or unsupported image file'), {
      code: 'INVALID_IMAGE'
    })
  );
  await expect(
    Service.uploadProductImages({
      actor,
      productId: 2,
      files,
      imageKind: 'thumbnail'
    })
  ).rejects.toMatchObject({ code: 'VALIDATION', statusCode: 400 });
  expect(imageStorage.discardUploads).toHaveBeenCalledWith(files);
});

test('legacy image fallback cannot serve a retained file after its product was deleted', async () => {
  config.productImages.readsEnabled = false;
  Product.findById.mockResolvedValue(null);
  ProductImage.findOne.mockResolvedValue(null);
  imageStorage.findImage.mockResolvedValue({ filePath: '/tmp/upload.jpg', mimetype: 'image/jpeg' });
  await expect(
    Service.getProductImagePath({ productId: 2, imageKind: 'thumbnail' })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(imageStorage.findImage).not.toHaveBeenCalled();
});

test('an update returns its snapshot without a second query after commit', async () => {
  let updated = false;
  Product.findById.mockImplementation(async () =>
    updated ? { ...product, title: 'Updated' } : product
  );
  Product.updateById.mockImplementationOnce(async () => {
    updated = true;
    return true;
  });
  withTransaction.mockImplementationOnce(async (operation) => {
    const value = await operation(tx);
    Product.findById.mockResolvedValue(null);
    return value;
  });
  await expect(
    Service.updateProduct({ actor, productId: 2, updates: { title: 'Updated' } })
  ).resolves.toMatchObject({ title: 'Updated' });
});

test('an uncertain image commit preserves the candidate file for reconciliation', async () => {
  const file = { path: '/tmp/upload.jpg' };
  imageStorage.commitUpload.mockResolvedValue({ storagePath: 'products/cover/2/new.jpg' });
  ProductImage.replaceFixed.mockResolvedValue('products/cover/2/previous.jpg');
  withTransaction.mockImplementationOnce(async (operation) => {
    await operation(tx);
    throw Object.assign(new Error('commit acknowledgement lost'), { commitOutcomeUnknown: true });
  });
  await expect(
    Service.uploadProductImages({ actor, productId: 2, files: [file], imageKind: 'cover' })
  ).rejects.toThrow('commit acknowledgement lost');
  expect(imageStorage.discardStoredImage).not.toHaveBeenCalled();
});

test('replacing a fixed image records retirement on the metadata transaction', async () => {
  config.productImages.retirementEnabled = true;
  imageStorage.commitUpload.mockResolvedValue({ storagePath: 'products/thumbnail/2/new.jpg' });
  ProductImage.replaceFixed.mockResolvedValue('products/thumbnail/2/old.jpg');
  await Service.uploadProductImages({
    actor,
    productId: 2,
    files: [{ path: '/tmp/staged' }],
    imageKind: 'thumbnail'
  });
  expect(retirement.enqueue).toHaveBeenCalledWith(
    {
      resource: 'product',
      resourceId: 2,
      relativePath: 'products/thumbnail/2/old.jpg',
      deleteAfter: expect.any(Date)
    },
    { tx }
  );
  expect(imageStorage.discardStoredImage).not.toHaveBeenCalled();
});

test('updateProduct checks rights with the transaction and a shared lock', async () => {
  await Service.updateProduct({ actor, productId: 2, updates: { title: 'Renamed' } });
  expect(Access.assertCanManageProduct).toHaveBeenCalledWith(
    { actor, product },
    { tx, lock: 'share' }
  );
});

test('moving a product into another community checks membership and unpublishes the listing', async () => {
  Product.findById.mockResolvedValue({ ...product, communityId: 3 });
  await Service.updateProduct({ actor, productId: 2, updates: { communityId: 4 } });
  expect(Access.assertCanUseCommunity).toHaveBeenCalledWith(
    { actor, communityId: 4, requiredRole: 'member' },
    { tx }
  );
  expect(ProductGlocalListing.unpublishByProductId).toHaveBeenCalledWith(2, { tx });
  expect(Product.updateById).toHaveBeenCalledWith(
    { productId: 2, ownerId: 7, updates: { communityId: 4 } },
    { tx }
  );
});

test('removing a product from its community unpublishes without a membership check', async () => {
  Product.findById.mockResolvedValue({ ...product, communityId: 3 });
  await Service.updateProduct({ actor, productId: 2, updates: { communityId: null } });
  expect(Access.assertCanUseCommunity).not.toHaveBeenCalled();
  expect(ProductGlocalListing.unpublishByProductId).toHaveBeenCalledWith(2, { tx });
});

test('an update that keeps the community does not unpublish', async () => {
  Product.findById.mockResolvedValue({ ...product, communityId: 3 });
  await Service.updateProduct({
    actor,
    productId: 2,
    updates: { communityId: 3, title: 'Renamed' }
  });
  expect(Access.assertCanUseCommunity).not.toHaveBeenCalled();
  expect(ProductGlocalListing.unpublishByProductId).not.toHaveBeenCalled();
});

test('getMyProducts lists products the caller manages', async () => {
  Product.findAll.mockResolvedValue([]);
  await Service.getMyProducts({ actor, filters: {} });
  expect(Product.findAll).toHaveBeenCalledWith(expect.objectContaining({ managedBy: 7 }), { tx });
  expect(Product.findAll.mock.calls[0][0]).not.toHaveProperty('ownerId');
});

test('getMyProducts lists every product for an admin', async () => {
  Product.findAll.mockResolvedValue([]);
  await Service.getMyProducts({
    actor: { userId: 7, role: 'admin' },
    filters: { type: 'market', offset: 50 }
  });
  const [filters] = Product.findAll.mock.calls[0];
  expect(filters).toMatchObject({ type: 'market', offset: 50 });
  expect(filters).not.toHaveProperty('managedBy');
  expect(filters).not.toHaveProperty('ownerId');
});

test('createProduct in a community requires membership', async () => {
  Product.insert.mockResolvedValue(2);
  await Service.createProduct({ actor, data: { title: 'New', communityId: 4 } });
  expect(Access.assertCanUseCommunity).toHaveBeenCalledWith(
    { actor, communityId: 4, requiredRole: 'member' },
    { tx }
  );
  expect(Product.insert).toHaveBeenCalledWith(
    expect.objectContaining({ communityId: 4, ownerId: 7 }),
    { tx }
  );
});

test('createProduct without a community skips the membership check', async () => {
  Product.insert.mockResolvedValue(2);
  await Service.createProduct({ actor, data: { title: 'New' } });
  expect(Access.assertCanUseCommunity).not.toHaveBeenCalled();
});

test('image upload admission checks rights on the read connection', async () => {
  await Service.authorizeProductImageUpload({ actor, productId: 2 });
  expect(Access.assertCanManageProduct).toHaveBeenCalledWith({ actor, product }, { tx });
});

const listing = { productId: 2, isPublished: true, isPinned: false, titleEn: 'Pumpkin shoots' };

test('a head publishes a community product listing', async () => {
  const head = { userId: 4, role: 'user' };
  Product.findById.mockResolvedValue({ ...product, ownerId: 1, communityId: 3 });
  Access.getCommunityRole.mockResolvedValue('head');
  ProductGlocalListing.findByProductId.mockResolvedValue(listing);
  await expect(
    Service.saveProductGlocalListing({ actor: head, productId: 2, listing })
  ).resolves.toEqual(listing);
  expect(Product.lockById).toHaveBeenCalledWith(2, { tx });
  expect(Access.getCommunityRole).toHaveBeenCalledWith(
    { actor: head, communityId: 3 },
    { tx, lock: 'share' }
  );
  expect(ProductGlocalListing.upsert).toHaveBeenCalledWith({ productId: 2, listing }, { tx });
});

test('the creator alone cannot edit the Glocal listing', async () => {
  Product.findById.mockResolvedValue({ ...product, communityId: 3 });
  Access.getCommunityRole.mockResolvedValue(null);
  await expect(
    Service.saveProductGlocalListing({ actor, productId: 2, listing })
  ).rejects.toMatchObject({
    code: 'FORBIDDEN',
    message: "Only a head of the product's community or an admin can edit its Glocal listing"
  });
  await expect(Service.getProductGlocalListing({ actor, productId: 2 })).rejects.toMatchObject({
    code: 'FORBIDDEN'
  });
  expect(ProductGlocalListing.upsert).not.toHaveBeenCalled();
});

test('only an admin edits a listing without a community', async () => {
  Product.findById.mockResolvedValue({ ...product, ownerId: 1, communityId: null });
  await expect(
    Service.saveProductGlocalListing({ actor: { userId: 4, role: 'user' }, productId: 2, listing })
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(Access.getCommunityRole).not.toHaveBeenCalled();
  ProductGlocalListing.findByProductId.mockResolvedValue(listing);
  await Service.saveProductGlocalListing({
    actor: { userId: 3, role: 'admin' },
    productId: 2,
    listing
  });
  expect(ProductGlocalListing.upsert).toHaveBeenCalledTimes(1);
});

describe('pin rule', () => {
  const head = { userId: 4, role: 'user' };
  const admin = { userId: 3, role: 'admin' };

  beforeEach(() => {
    Product.findById.mockResolvedValue({ ...product, ownerId: 1, communityId: 3 });
    Access.getCommunityRole.mockResolvedValue('head');
  });

  test('head save without isPinned keeps the pin', async () => {
    ProductGlocalListing.findByProductId.mockResolvedValue({ ...listing, isPinned: true });
    await Service.saveProductGlocalListing({
      actor: head,
      productId: 2,
      listing: { isPublished: true, titleEn: 'X' }
    });
    expect(ProductGlocalListing.findByProductId).toHaveBeenCalledWith(2, { tx });
    expect(ProductGlocalListing.upsert).toHaveBeenCalledWith(
      { productId: 2, listing: { isPublished: true, titleEn: 'X', isPinned: true } },
      { tx }
    );
  });

  test('head save of a new listing without isPinned stores false', async () => {
    ProductGlocalListing.findByProductId.mockResolvedValueOnce(null);
    await Service.saveProductGlocalListing({
      actor: head,
      productId: 2,
      listing: { isPublished: true }
    });
    expect(ProductGlocalListing.upsert.mock.calls[0][0].listing.isPinned).toBe(false);
  });

  test('head sending the stored isPinned is saved', async () => {
    ProductGlocalListing.findByProductId.mockResolvedValue({ ...listing, isPinned: true });
    await Service.saveProductGlocalListing({
      actor: head,
      productId: 2,
      listing: { isPublished: true, isPinned: true }
    });
    expect(ProductGlocalListing.upsert.mock.calls[0][0].listing.isPinned).toBe(true);
  });

  test('head changing isPinned is refused', async () => {
    ProductGlocalListing.findByProductId.mockResolvedValue({ ...listing, isPinned: false });
    await expect(
      Service.saveProductGlocalListing({
        actor: head,
        productId: 2,
        listing: { isPublished: true, isPinned: true }
      })
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'Only an admin can pin a product on Glocal'
    });
    expect(ProductGlocalListing.upsert).not.toHaveBeenCalled();
  });

  test('head pinning a new listing is refused', async () => {
    ProductGlocalListing.findByProductId.mockResolvedValue(null);
    await expect(
      Service.saveProductGlocalListing({
        actor: head,
        productId: 2,
        listing: { isPublished: true, isPinned: true }
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(ProductGlocalListing.upsert).not.toHaveBeenCalled();
  });

  test('admin can pin', async () => {
    ProductGlocalListing.findByProductId.mockResolvedValue({ ...listing, isPinned: false });
    await Service.saveProductGlocalListing({
      actor: admin,
      productId: 2,
      listing: { isPublished: true, isPinned: true }
    });
    expect(ProductGlocalListing.upsert.mock.calls[0][0].listing.isPinned).toBe(true);
  });

  test('admin save without isPinned keeps the pin', async () => {
    ProductGlocalListing.findByProductId.mockResolvedValue({ ...listing, isPinned: true });
    await Service.saveProductGlocalListing({
      actor: admin,
      productId: 2,
      listing: { isPublished: true }
    });
    expect(ProductGlocalListing.upsert.mock.calls[0][0].listing.isPinned).toBe(true);
  });
});

test('deleting a product retires every image path as a product resource', async () => {
  config.productImages.retirementEnabled = true;
  Product.deleteById.mockResolvedValue(true);
  ProductImage.findForProducts.mockResolvedValue([
    { relativePath: 'products/thumbnail/2/a.jpg' },
    { relativePath: 'products/images/2/b.jpg' }
  ]);
  await Service.deleteProduct({ actor, productId: 2 });
  expect(retirement.enqueue.mock.calls.map(([row]) => [row.resource, row.resourceId, row.relativePath])).toEqual([
    ['product', 2, 'products/thumbnail/2/a.jpg'],
    ['product', 2, 'products/images/2/b.jpg']
  ]);
});

test('a fixed upload returns the version stored by the write transaction', async () => {
  imageStorage.commitUpload.mockResolvedValue({ storagePath: 'products/cover/2/new.jpg' });
  ProductImage.replaceFixed.mockResolvedValue(null);
  ProductImage.findOne.mockResolvedValue({ version: 5 });
  const uploaded = await Service.uploadProductImages({
    actor,
    productId: 2,
    files: [{ path: '/tmp/new.jpg' }],
    imageKind: 'cover'
  });
  expect(ProductImage.findOne).toHaveBeenCalledWith({ productId: 2, role: 'cover' }, { tx });
  expect(uploaded).toEqual([expect.objectContaining({ storagePath: 'products/cover/2/new.jpg', version: 5 })]);
});

test('gallery uploads return the version of each stored row', async () => {
  imageStorage.commitUpload
    .mockResolvedValueOnce({ storagePath: 'products/images/2/a.jpg', index: 3 })
    .mockResolvedValueOnce({ storagePath: 'products/images/2/b.jpg', index: 4 });
  ProductImage.listGallery.mockResolvedValue([
    { imageId: 2, version: 9 },
    { imageId: 3, version: 1 },
    { imageId: 4, version: 1 }
  ]);
  const uploaded = await Service.uploadProductImages({
    actor,
    productId: 2,
    files: [{ path: '/tmp/a.jpg' }, { path: '/tmp/b.jpg' }],
    imageKind: 'images'
  });
  expect(ProductImage.listGallery).toHaveBeenCalledWith(2, { tx });
  expect(uploaded.map((file) => [file.index, file.version])).toEqual([[3, 1], [4, 1]]);
});
