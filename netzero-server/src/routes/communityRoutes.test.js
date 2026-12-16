jest.mock('../middleware/auth', () => ({
  authenticateToken: (req, res, next) => {
    req.user = { userId: 4, role: req.headers['x-test-role'] || 'user' };
    next();
  },
  authorizeRoles:
    (...roles) =>
    (req, res, next) =>
      roles.includes(req.user.role)
        ? next()
        : res.status(403).json({ success: false, message: 'Access denied' })
}));
jest.mock('../services/CommunityService', () => ({
  listCommunities: jest.fn(),
  listAllCommunities: jest.fn(),
  getCommunityBySlug: jest.fn(),
  listMyCommunities: jest.fn(),
  createCommunity: jest.fn(),
  updateCommunity: jest.fn(),
  listMembers: jest.fn(),
  addMember: jest.fn(),
  updateMember: jest.fn(),
  removeMember: jest.fn()
}));

const express = require('express');
const request = require('supertest');
const CommunityService = require('../services/CommunityService');
const communityRoutes = require('./communityRoutes');
const { errorHandler } = require('../middleware/errorHandler');

const app = express();
app.use(express.json());
app.use('/api/v1/communities', communityRoutes);
app.use(errorHandler);

const community = {
  communityId: 1,
  slug: 'hmong-nan-khun-sathan',
  nameTh: 'ชุมชนชาวม้งน่าน',
  nameEn: 'Hmong Community of Nan',
  type: 'community',
  region: 'north',
  province: 'Nan',
  status: 'active'
};
const publicMember = {
  communityId: 1,
  userId: 9,
  role: 'member',
  displayNameTh: null,
  displayNameEn: 'Pok',
  titleTh: 'ช่าง',
  titleEn: 'Artisan',
  expertise: [{ th: 'ย้อม', en: 'Dyeing' }],
  photoUrl: 'images/communities/x/pok.jpg',
  firstName: 'Pok',
  lastName: 'Dee'
};

beforeEach(() => jest.clearAllMocks());

test('the public list sets the public cache header and hides account fields', async () => {
  CommunityService.listCommunities.mockResolvedValue([{ ...community, members: [publicMember] }]);
  const response = await request(app).get('/api/v1/communities?limit=10');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('public, max-age=60');
  expect(response.body.count).toBe(1);
  expect(response.body.data[0]).toEqual({
    id: 1,
    slug: 'hmong-nan-khun-sathan',
    name: { th: 'ชุมชนชาวม้งน่าน', en: 'Hmong Community of Nan' },
    type: 'community',
    region: 'north',
    province: 'Nan',
    status: 'active',
    members: [
      {
        displayName: { th: 'Pok Dee', en: 'Pok' },
        title: { th: 'ช่าง', en: 'Artisan' },
        expertise: [{ th: 'ย้อม', en: 'Dyeing' }],
        photoUrl: 'images/communities/x/pok.jpg',
        role: 'member'
      }
    ]
  });
  expect(CommunityService.listCommunities).toHaveBeenCalledWith({ page: { limit: 10 } });
});

test('/my is no-store', async () => {
  CommunityService.listMyCommunities.mockResolvedValue([{ community, role: 'head' }]);
  const response = await request(app).get('/api/v1/communities/my');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body.data[0].role).toBe('head');
  expect(response.body.data[0].community.slug).toBe('hmong-nan-khun-sathan');
});

test('POST is admin only', async () => {
  const body = { slug: 'new-community', nameTh: 'ใหม่', nameEn: 'New' };
  expect((await request(app).post('/api/v1/communities').send(body)).status).toBe(403);
  CommunityService.createCommunity.mockResolvedValue({ ...community, slug: 'new-community' });
  const created = await request(app)
    .post('/api/v1/communities')
    .set('x-test-role', 'admin')
    .send(body);
  expect(created.status).toBe(201);
  expect(CommunityService.createCommunity.mock.calls[0][0].data).toEqual({
    slug: 'new-community',
    nameTh: 'ใหม่',
    nameEn: 'New',
    type: 'community'
  });
});

test('reserved and numeric slugs are rejected', async () => {
  for (const slug of ['my', '123', 'Bad-Slug']) {
    const response = await request(app)
      .post('/api/v1/communities')
      .set('x-test-role', 'admin')
      .send({ slug, nameTh: 'ก', nameEn: 'A' });
    expect(response.status).toBe(400);
  }
});

test('a photoUrl outside images/ is rejected', async () => {
  CommunityService.updateMember.mockResolvedValue({ ...publicMember, showOnGlocal: true });
  const patch = (photoUrl) =>
    request(app).patch('/api/v1/communities/1/members/9').send({ photoUrl });
  expect((await patch('https://tracker.example/pixel.jpg')).status).toBe(400);
  expect((await patch('images/../secrets.png')).status).toBe(400);
  expect((await patch('images/communities/x/pok.gif')).status).toBe(400);
  expect((await patch('images/communities/x/pok.jpg')).status).toBe(200);
});

test('member updates pass the agreement separately from the stored fields', async () => {
  CommunityService.updateMember.mockResolvedValue({ ...publicMember, showOnGlocal: true });
  const response = await request(app)
    .patch('/api/v1/communities/1/members/9')
    .send({ showOnGlocal: true, memberAgreed: true, displayName: { th: 'ป๊อก', en: 'Pok' } });
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(CommunityService.updateMember.mock.calls[0][0]).toEqual({
    actor: { userId: 4, role: 'user' },
    communityId: 1,
    userId: 9,
    updates: { showOnGlocal: true, displayNameTh: 'ป๊อก', displayNameEn: 'Pok' },
    hasMemberAgreed: true
  });
});

test('adding a member maps email and role', async () => {
  CommunityService.addMember.mockResolvedValue(publicMember);
  const response = await request(app)
    .post('/api/v1/communities/1/members')
    .send({ email: 'New@Example.com', role: 'head' });
  expect(response.status).toBe(201);
  expect(CommunityService.addMember.mock.calls[0][0].data).toEqual({
    email: 'new@example.com',
    role: 'head'
  });
});

test('the slug route serves one community with its public members', async () => {
  CommunityService.getCommunityBySlug.mockResolvedValue({ ...community, members: [] });
  const response = await request(app).get('/api/v1/communities/hmong-nan-khun-sathan');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('public, max-age=60');
  expect(CommunityService.getCommunityBySlug).toHaveBeenCalledWith({
    slug: 'hmong-nan-khun-sathan'
  });
});

test('the admin list is admin only, private and shows archived and headless communities', async () => {
  CommunityService.listAllCommunities.mockResolvedValue([
    { ...community, status: 'archived', activeHeadCount: 0 }
  ]);
  expect((await request(app).get('/api/v1/communities/admin/list')).status).toBe(403);
  const response = await request(app)
    .get('/api/v1/communities/admin/list?limit=10')
    .set('x-test-role', 'admin');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body.data[0]).toMatchObject({ id: 1, status: 'archived', activeHeadCount: 0 });
  expect(CommunityService.listAllCommunities).toHaveBeenCalledWith({ page: { limit: 10 } });
});
