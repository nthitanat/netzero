process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://api.example.test';

jest.mock('../services/GlocalProductService', () => ({
  listCatalogProducts: jest.fn(),
  getCatalogProduct: jest.fn()
}));

const express = require('express');
const request = require('supertest');
const GlocalProductService = require('../services/GlocalProductService');
const glocalProductRoutes = require('./glocalProductRoutes');
const { errorHandler } = require('../middleware/errorHandler');
const { applicationError } = require('../errors/applicationError');

const app = express();
app.use('/api/v1/glocal/products', glocalProductRoutes);
app.use(errorHandler);

const catalogRow = {
  product: {
    productId: 12,
    title: 'ยอดฟักทอง',
    description: 'ผักสด',
    price: '20.00',
    stockQuantity: 3,
    isRecommended: true,
    category: 'fruit-vegetable',
    priceOnRequest: false,
    priceNoteTh: null,
    unitTh: null,
    materialsTh: null,
    certifications: ['Organic']
  },
  listing: {
    isPinned: false,
    titleEn: null,
    descriptionEn: 'Fresh shoots',
    priceNoteEn: null,
    unitEn: '100g bundle',
    materialsEn: null
  },
  community: { communityId: 4, slug: 'hmong-nan-khun-sathan', nameTh: 'ม้ง', nameEn: 'Hmong' },
  images: [
    { role: 'cover', imageId: null },
    { role: 'gallery', imageId: 3 }
  ]
};

beforeEach(() => jest.clearAllMocks());

test('catalog JSON has numeric prices, Thai fallback for English and no owner fields', async () => {
  GlocalProductService.getCatalogProduct.mockResolvedValue(catalogRow);
  const response = await request(app).get('/api/v1/glocal/products/12');
  expect(response.status).toBe(200);
  const data = response.body.data;
  expect(data).toEqual({
    id: 12,
    community: { slug: 'hmong-nan-khun-sathan', name: { th: 'ม้ง', en: 'Hmong' } },
    name: { th: 'ยอดฟักทอง', en: 'ยอดฟักทอง' },
    description: { th: 'ผักสด', en: 'Fresh shoots' },
    category: 'fruit-vegetable',
    price: { amount: 20, currency: 'THB', note: null },
    unit: '100g bundle',
    materials: null,
    certifications: ['Organic'],
    images: [
      'https://api.example.test/api/v1/products/12/cover',
      'https://api.example.test/api/v1/products/12/images/3'
    ],
    inStock: true,
    featured: true,
    isPinned: false,
    reservable: true
  });
  expect(typeof data.price.amount).toBe('number');
  for (const key of ['user_id', 'owner', 'email', 'address', 'coordinate']) {
    expect(Object.keys(data)).not.toContain(key);
  }
});

test('price on request: amount null, note set, reservable false', async () => {
  GlocalProductService.getCatalogProduct.mockResolvedValue({
    ...catalogRow,
    product: {
      ...catalogRow.product,
      stockQuantity: 0,
      priceOnRequest: true,
      priceNoteTh: 'ติดต่อสอบถาม',
      materialsTh: 'ผ้าฝ้าย'
    },
    listing: { ...catalogRow.listing, priceNoteEn: null, materialsEn: 'Cotton' }
  });
  const data = (await request(app).get('/api/v1/glocal/products/12')).body.data;
  expect(data.price).toEqual({
    amount: null,
    currency: 'THB',
    note: { th: 'ติดต่อสอบถาม', en: 'ติดต่อสอบถาม' }
  });
  expect(data.materials).toEqual({ th: 'ผ้าฝ้าย', en: 'Cotton' });
  expect(data.reservable).toBe(false);
  expect(data.inStock).toBe(false);
});

test('catalog reads facts from the product', async () => {
  const herb = {
    ...catalogRow,
    product: {
      ...catalogRow.product,
      priceOnRequest: true,
      priceNoteTh: 'ก',
      unitTh: 'มัด',
      category: 'herb'
    },
    listing: { ...catalogRow.listing, priceNoteEn: 'a', unitEn: null }
  };
  GlocalProductService.getCatalogProduct.mockResolvedValue(herb);
  const data = (await request(app).get('/api/v1/glocal/products/12')).body.data;
  expect(data.price.amount).toBeNull();
  expect(data.price.note).toEqual({ th: 'ก', en: 'a' });
  expect(data.unit).toBe('มัด');
  expect(data.category).toBe('herb');
  expect(data.reservable).toBe(false);
  expect(data.certifications).toEqual(['Organic']);

  GlocalProductService.getCatalogProduct.mockResolvedValue({
    ...herb,
    listing: { ...herb.listing, unitEn: '100g' }
  });
  const english = (await request(app).get('/api/v1/glocal/products/12')).body.data;
  expect(english.unit).toBe('100g');
});

test('a product with no unit gives a null unit', async () => {
  GlocalProductService.getCatalogProduct.mockResolvedValue({
    ...catalogRow,
    listing: { ...catalogRow.listing, unitEn: null }
  });
  const data = (await request(app).get('/api/v1/glocal/products/12')).body.data;
  expect(data.unit).toBeNull();
});

test('category filter accepts a code and refuses vegetable', async () => {
  GlocalProductService.listCatalogProducts.mockResolvedValue([]);
  expect((await request(app).get('/api/v1/glocal/products?category=herb')).status).toBe(200);
  expect(GlocalProductService.listCatalogProducts.mock.calls[0][0].filters.category).toBe('herb');
  expect((await request(app).get('/api/v1/glocal/products?category=vegetable')).status).toBe(400);
});

test('unpublished id is 404', async () => {
  GlocalProductService.getCatalogProduct.mockRejectedValue(
    applicationError('NOT_FOUND', 'Product not found')
  );
  const response = await request(app).get('/api/v1/glocal/products/99');
  expect(response.status).toBe(404);
  expect(response.headers['cache-control']).not.toBe('public, max-age=60');
});

test('responses carry public, max-age=60 and filters reach the service', async () => {
  GlocalProductService.listCatalogProducts.mockResolvedValue([catalogRow]);
  const response = await request(app).get(
    '/api/v1/glocal/products?communitySlug=hmong-nan-khun-sathan&category=fruit-vegetable&featured=true&limit=10'
  );
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('public, max-age=60');
  expect(response.body.count).toBe(1);
  expect(GlocalProductService.listCatalogProducts.mock.calls[0][0]).toEqual({
    filters: {
      communitySlug: 'hmong-nan-khun-sathan',
      category: 'fruit-vegetable',
      isFeatured: true,
      limit: 10,
      offset: undefined
    }
  });
});

test('unknown categories and malformed slugs are rejected', async () => {
  expect((await request(app).get('/api/v1/glocal/products?category=furniture')).status).toBe(400);
  expect((await request(app).get('/api/v1/glocal/products?communitySlug=Bad%20Slug')).status).toBe(
    400
  );
});

test('catalog image URLs carry the metadata version and legacy rows carry none', async () => {
  GlocalProductService.getCatalogProduct.mockResolvedValue({
    ...catalogRow,
    images: [
      { role: 'cover', imageId: null, version: 4 },
      { role: 'gallery', imageId: 3, version: 2 },
      { role: 'gallery', imageId: 5 }
    ]
  });
  const data = (await request(app).get('/api/v1/glocal/products/12')).body.data;
  expect(data.images).toEqual([
    'https://api.example.test/api/v1/products/12/cover?v=4',
    'https://api.example.test/api/v1/products/12/images/3?v=2',
    'https://api.example.test/api/v1/products/12/images/5'
  ]);
});
