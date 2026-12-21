const { createAssistantReadService } = require('./AssistantReadService');

const BASE = 'https://netzero.example/api/v1';
const LINE_ID = 'U' + 'a'.repeat(32);
const row = (overrides = {}) => ({
  productId: 4,
  title: 'Brown rice',
  description: 'Organic brown rice from Ban Rak. '.repeat(20),
  price: '120.00',
  type: 'market',
  stockQuantity: 8,
  address: 'Seller address',
  owner: { firstName: 'Seller', lastName: 'Name', email: 'seller@example.com' },
  community: { communityId: 2, slug: 'ban-rak', nameTh: 'บ้านรัก', nameEn: 'Ban Rak' },
  images: [{ role: 'thumbnail', version: 3 }],
  ...overrides
});
function fakes(overrides = {}) {
  return {
    products: {
      searchProducts: jest.fn(async () => [row()]),
      getProductById: jest.fn(async () => row()),
      listProducts: jest.fn(async () => [row()]),
      ...overrides.products
    },
    reservations: {
      getMyReservations: jest.fn(async () => [
        {
          reservationId: 9,
          customerId: 77,
          productId: 4,
          quantity: 2,
          reservedUnitPrice: '120.00',
          optionOfDelivery: 'delivery',
          shippingAddress: '1 Secret Road',
          note: 'call me',
          userNote: 'n',
          pickupDate: null,
          createdAt: new Date('2026-12-18T03:00:00Z'),
          status: 'pending',
          product: { id: 4, title: 'Brown rice', price: '120.00' },
          customer: { firstName: 'A', lastName: 'B', email: 'a@b.c', phone: '0812345678' },
          owner: { email: 'seller@example.com' },
          event: null
        }
      ]),
      ...overrides.reservations
    },
    accounts: {
      resolveLinkedUser: jest.fn(async () => ({ userId: 77, role: 'user', isLineOnly: true })),
      ...overrides.accounts
    },
    users: {
      getCurrentUser: jest.fn(async () => ({
        userId: 77,
        firstName: 'Somchai',
        lastName: 'J',
        email: 'a@b.c',
        phone: '0812345678'
      })),
      ...overrides.users
    }
  };
}
const make = (deps = fakes(), options = {}) =>
  createAssistantReadService({ ...deps, publicApiBase: BASE, imageReadsEnabled: true, ...options });

describe('AssistantReadService', () => {
  test('exports only the read functions', () => {
    expect(Object.keys(make()).sort()).toEqual([
      'getProduct',
      'listCatalog',
      'readOwnName',
      'readOwnReservations',
      'searchProducts'
    ]);
  });

  test('search is market-only, at most 5, and maps the product shape', async () => {
    const deps = fakes();
    const result = await make(deps).searchProducts('  rice ');
    expect(deps.products.searchProducts).toHaveBeenCalledWith({
      searchTerm: 'rice',
      filters: { type: 'market', limit: 5, offset: 0 }
    });
    expect(result).toEqual([
      {
        productId: 4,
        name: 'Brown rice',
        price: 120,
        stockQuantity: 8,
        communityName: 'Ban Rak',
        community: 'Ban Rak',
        imageUrl: BASE + '/products/4/thumbnail?v=3'
      }
    ]);
    expect(JSON.stringify(result)).not.toMatch(/seller@example|Seller address|description/);
  });

  test('search drops anything that is not a market product and caps at 5', async () => {
    const rows = [
      row({ productId: 1, type: 'willing' }),
      ...Array.from({ length: 7 }, (_, i) => row({ productId: 10 + i }))
    ];
    const deps = fakes({ products: { searchProducts: jest.fn(async () => rows) } });
    const result = await make(deps).searchProducts('rice');
    expect(result.map((p) => p.productId)).toEqual([10, 11, 12, 13, 14]);
  });

  test('search text is limited to 100 characters and empty text finds nothing', async () => {
    const deps = fakes();
    await make(deps).searchProducts('x'.repeat(150));
    expect(deps.products.searchProducts.mock.calls[0][0].searchTerm).toHaveLength(100);
    await expect(make(deps).searchProducts('   ')).resolves.toEqual([]);
    expect(deps.products.searchProducts).toHaveBeenCalledTimes(1);
  });

  test('image url: no thumbnail row gives none when image reads are on; legacy url when off', async () => {
    const deps = fakes({
      products: { searchProducts: jest.fn(async () => [row({ images: [] })]) }
    });
    const [on] = await make(deps).searchProducts('rice');
    expect(on.imageUrl).toBeUndefined();
    const [off] = await make(deps, { imageReadsEnabled: false }).searchProducts('rice');
    expect(off.imageUrl).toBe(BASE + '/products/4/thumbnail');
  });

  test('a product without a community uses the Thai name or none', async () => {
    const deps = fakes({
      products: {
        searchProducts: jest.fn(async () => [
          row({ productId: 1, community: null }),
          row({ productId: 2, community: { nameTh: 'บ้านรัก', nameEn: null } })
        ])
      }
    });
    const [none, thai] = await make(deps).searchProducts('rice');
    expect(none.communityName).toBeUndefined();
    expect(thai.communityName).toBe('บ้านรัก');
  });

  test('getProduct cuts the description to 300 characters and hides other types', async () => {
    const deps = fakes();
    const product = await make(deps).getProduct(4);
    expect(deps.products.getProductById).toHaveBeenCalledWith({ productId: 4 });
    expect(Array.from(product.description).length).toBeLessThanOrEqual(300);
    expect(product).toMatchObject({ productId: 4, name: 'Brown rice', price: 120 });
    const other = fakes({
      products: { getProductById: jest.fn(async () => row({ type: 'barter' })) }
    });
    await expect(make(other).getProduct(4)).resolves.toBeNull();
    const missing = fakes({
      products: {
        getProductById: jest.fn(async () =>
          Promise.reject(Object.assign(new Error('x'), { code: 'NOT_FOUND' }))
        )
      }
    });
    await expect(make(missing).getProduct(4)).resolves.toBeNull();
  });

  test('a price-on-request product is a card with no price, in search and in details', async () => {
    const onRequest = row({ price: '0.00', priceOnRequest: true });
    const deps = fakes({
      products: {
        searchProducts: jest.fn(async () => [
          onRequest,
          row({ productId: 5, priceOnRequest: false })
        ]),
        getProductById: jest.fn(async () => onRequest)
      }
    });
    const [requested, priced] = await make(deps).searchProducts('rice');
    expect(requested).toMatchObject({ productId: 4, priceOnRequest: true, price: null });
    expect(priced.price).toBe(120);
    expect(priced).not.toHaveProperty('priceOnRequest');
    await expect(make(deps).getProduct(4)).resolves.toMatchObject({
      priceOnRequest: true,
      price: null
    });
  });

  test('getProduct refuses a bad id without reading', async () => {
    const deps = fakes();
    for (const id of [0, -1, 1.5, '4', null, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(make(deps).getProduct(id)).resolves.toBeNull();
    }
    expect(deps.products.getProductById).not.toHaveBeenCalled();
  });

  test('other read errors are rethrown', async () => {
    const failure = Object.assign(new Error('busy'), { code: 'SERVICE_BUSY' });
    const deps = fakes({
      products: { getProductById: jest.fn(async () => Promise.reject(failure)) }
    });
    await expect(make(deps).getProduct(4)).rejects.toBe(failure);
  });

  test('listCatalog lists up to 10 in-stock market products', async () => {
    const deps = fakes();
    const result = await make(deps).listCatalog();
    expect(deps.products.listProducts).toHaveBeenCalledWith({
      filters: { type: 'market', inStock: true, limit: 10, offset: 0 }
    });
    expect(result[0]).toMatchObject({ productId: 4, name: 'Brown rice' });
  });

  test('readOwnReservations reads as the linked customer and returns no address, email or phone', async () => {
    const deps = fakes();
    const result = await make(deps).readOwnReservations(LINE_ID);
    expect(deps.accounts.resolveLinkedUser).toHaveBeenCalledWith(LINE_ID);
    expect(deps.reservations.getMyReservations).toHaveBeenCalledWith({
      actor: { userId: 77, role: 'user' }
    });
    expect(result).toEqual([
      {
        reservationId: 9,
        productName: 'Brown rice',
        quantity: 2,
        reservedUnitPrice: 120,
        optionOfDelivery: 'delivery',
        date: '2026-12-18T03:00:00.000Z',
        status: 'pending'
      }
    ]);
    expect(JSON.stringify(result)).not.toMatch(/Secret Road|a@b\.c|0812345678|seller@|call me/);
  });

  test('readOwnReservations uses the pickup date and event title when present', async () => {
    const deps = fakes({
      reservations: {
        getMyReservations: jest.fn(async () => [
          {
            reservationId: 3,
            quantity: 1,
            reservedUnitPrice: null,
            optionOfDelivery: 'pickup',
            pickupDate: '2026-12-25',
            createdAt: new Date('2026-12-18T03:00:00Z'),
            status: 'confirmed',
            product: { title: 'Mango' },
            event: { id: 5, title: 'Market day', location: 'Hall' }
          }
        ])
      }
    });
    const [item] = await make(deps).readOwnReservations(LINE_ID);
    expect(item).toEqual({
      reservationId: 3,
      productName: 'Mango',
      quantity: 1,
      reservedUnitPrice: null,
      optionOfDelivery: 'pickup',
      date: '2026-12-25',
      eventTitle: 'Market day',
      status: 'confirmed'
    });
  });

  test('an unlinked sender gets null and nothing is read', async () => {
    const deps = fakes({ accounts: { resolveLinkedUser: jest.fn(async () => null) } });
    await expect(make(deps).readOwnReservations(LINE_ID)).resolves.toBeNull();
    await expect(make(deps).readOwnName(LINE_ID)).resolves.toBeNull();
    expect(deps.reservations.getMyReservations).not.toHaveBeenCalled();
    expect(deps.users.getCurrentUser).not.toHaveBeenCalled();
  });

  test('a bad line id is refused without reading', async () => {
    const deps = fakes();
    await expect(make(deps).readOwnReservations('')).resolves.toBeNull();
    await expect(make(deps).readOwnName(undefined)).resolves.toBeNull();
    expect(deps.accounts.resolveLinkedUser).not.toHaveBeenCalled();
  });

  test('readOwnName returns only the first name', async () => {
    const deps = fakes();
    await expect(make(deps).readOwnName(LINE_ID)).resolves.toBe('Somchai');
    expect(deps.users.getCurrentUser).toHaveBeenCalledWith({ actor: { userId: 77, role: 'user' } });
    const blank = fakes({ users: { getCurrentUser: jest.fn(async () => ({ firstName: ' ' })) } });
    await expect(make(blank).readOwnName(LINE_ID)).resolves.toBeNull();
  });
});
