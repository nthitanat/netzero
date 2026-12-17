process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://api.example.test';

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
  removeMember: jest.fn(),
  linkMemberAccount: jest.fn(),
  unlinkMemberAccount: jest.fn(),
  authorizeMemberPhotoUpload: jest.fn(),
  uploadMemberPhoto: jest.fn(),
  removeMemberPhoto: jest.fn(),
  getMemberPhotoForEditor: jest.fn()
}));

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
  memberId: 31,
  userId: 9,
  role: 'member',
  displayNameTh: null,
  displayNameEn: 'Pok',
  titleTh: 'ช่าง',
  titleEn: 'Artisan',
  expertise: [{ th: 'ย้อม', en: 'Dyeing' }],
  firstName: 'Pok',
  lastName: 'Dee',
  photoImageId: 70,
  photoVersion: 2
};
const managedMember = {
  ...publicMember,
  isLeader: true,
  showOnGlocal: true,
  displayOrder: 2,
  occupationTh: 'ช่างทอ',
  occupationEn: null,
  cuAlumni: true,
  cuDetails: { graduationYear: 2012 },
  glocalConsentBy: 4,
  glocalConsentAt: '2026-12-17T00:00:00.000Z',
  linkedAt: '2026-12-16T00:00:00.000Z',
  joinedAt: '2026-12-01T00:00:00.000Z',
  email: 'pok@example.test'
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
        displayName: { th: 'Pok', en: 'Pok' },
        title: { th: 'ช่าง', en: 'Artisan' },
        expertise: [{ th: 'ย้อม', en: 'Dyeing' }],
        photoUrl: 'https://api.example.test/api/v1/communities/1/images/70?v=2',
        role: 'member'
      }
    ]
  });
  expect(CommunityService.listCommunities).toHaveBeenCalledWith({ page: { limit: 10 } });
});

test('the public list uses the account name only for a nameless row with recorded agreement', async () => {
  const nameless = { ...publicMember, displayNameTh: null, displayNameEn: null };
  CommunityService.listCommunities.mockResolvedValue([
    {
      ...community,
      members: [
        { ...nameless, glocalConsentAt: '2026-12-17T00:00:00.000Z' },
        { ...nameless, glocalConsentAt: null },
        { ...publicMember, glocalConsentAt: '2026-12-17T00:00:00.000Z' }
      ]
    }
  ]);
  const { data } = (await request(app).get('/api/v1/communities')).body;
  expect(data[0].members.map((member) => member.displayName)).toEqual([
    { th: 'Pok Dee', en: 'Pok Dee' },
    { th: '', en: '' },
    { th: 'Pok', en: 'Pok' }
  ]);
});

test('/my is no-store and names the caller\'s own member row', async () => {
  CommunityService.listMyCommunities.mockResolvedValue([
    { community, role: 'head', memberId: 16101, showOnGlocal: true }
  ]);
  const response = await request(app).get('/api/v1/communities/my');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body.data[0].role).toBe('head');
  expect(response.body.data[0].community.slug).toBe('hmong-nan-khun-sathan');
  expect(response.body.data[0].memberId).toBe(16101);
  expect(response.body.data[0].showOnGlocal).toBe(true);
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

test('a photoUrl is no longer accepted on member updates', async () => {
  const response = await request(app)
    .patch('/api/v1/communities/1/members/31')
    .send({ photoUrl: 'images/communities/x/pok.jpg' });
  expect(response.status).toBe(400);
  expect(CommunityService.updateMember).not.toHaveBeenCalled();
});

test('member updates pass the agreement separately from the stored fields', async () => {
  CommunityService.updateMember.mockResolvedValue({ ...publicMember, showOnGlocal: true });
  const response = await request(app)
    .patch('/api/v1/communities/1/members/31')
    .send({ showOnGlocal: true, memberAgreed: true, displayName: { th: 'ป๊อก', en: 'Pok' } });
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(CommunityService.updateMember.mock.calls[0][0]).toEqual({
    actor: { userId: 4, role: 'user' },
    communityId: 1,
    memberId: 31,
    updates: { showOnGlocal: true, displayNameTh: 'ป๊อก', displayNameEn: 'Pok' },
    hasMemberAgreed: true
  });
});

test('member updates map the leader flag, occupation and CU fields', async () => {
  CommunityService.updateMember.mockResolvedValue(managedMember);
  const cuDetails = {
    researchProjects: [{ th: 'โครงการ', en: 'Project' }],
    collaborations: [],
    advisor: { th: 'ครู', en: null },
    faculty: null,
    major: { th: 'วิทย์', en: 'Science' },
    graduationYear: 2012
  };
  const response = await request(app)
    .patch('/api/v1/communities/1/members/31')
    .send({ isLeader: true, occupation: { th: 'ช่างทอ' }, cuAlumni: true, cuDetails });
  expect(response.status).toBe(200);
  expect(CommunityService.updateMember.mock.calls[0][0].updates).toEqual({
    isLeader: true,
    occupationTh: 'ช่างทอ',
    cuAlumni: true,
    cuDetails
  });
  const cleared = await request(app)
    .patch('/api/v1/communities/1/members/31')
    .send({ cuAlumni: null, cuDetails: null });
  expect(cleared.status).toBe(200);
  expect(CommunityService.updateMember.mock.calls[1][0].updates).toEqual({
    cuAlumni: null,
    cuDetails: null
  });
  for (const bad of [
    { cuDetails: { graduationYear: 'soon' } },
    { cuDetails: { unknownKey: 1 } },
    { cuDetails: { researchProjects: [{ th: '' }] } },
    { occupation: { th: 'x'.repeat(256) } }
  ]) {
    expect((await request(app).patch('/api/v1/communities/1/members/31').send(bad)).status).toBe(
      400
    );
  }
});

test('the managed member shape carries the member id, account state and photo', async () => {
  CommunityService.listMembers.mockResolvedValue([
    managedMember,
    {
      ...managedMember,
      memberId: 32,
      userId: null,
      email: undefined,
      photoImageId: null,
      photoVersion: null,
      glocalConsentBy: null,
      glocalConsentAt: null,
      linkedAt: null,
      firstName: undefined,
      lastName: undefined
    }
  ]);
  const response = await request(app).get('/api/v1/communities/1/members');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body.data[0]).toEqual({
    memberId: 31,
    userId: 9,
    hasAccount: true,
    firstName: 'Pok',
    lastName: 'Dee',
    email: 'pok@example.test',
    displayName: { th: null, en: 'Pok' },
    title: { th: 'ช่าง', en: 'Artisan' },
    occupation: { th: 'ช่างทอ', en: null },
    expertise: [{ th: 'ย้อม', en: 'Dyeing' }],
    cuAlumni: true,
    cuDetails: { graduationYear: 2012 },
    photo: { url: 'https://api.example.test/api/v1/communities/1/images/70?v=2', version: 2 },
    role: 'member',
    isLeader: true,
    showOnGlocal: true,
    displayOrder: 2,
    joinedAt: '2026-12-01T00:00:00.000Z',
    linkedAt: '2026-12-16T00:00:00.000Z',
    glocalConsent: { confirmedBy: 4, confirmedAt: '2026-12-17T00:00:00.000Z' }
  });
  expect(response.body.data[1]).toMatchObject({
    memberId: 32,
    userId: null,
    hasAccount: false,
    photo: null,
    glocalConsent: null,
    linkedAt: null
  });
  expect(response.body.data[1]).not.toHaveProperty('email');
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

test('adding without an email adds a profile-only member', async () => {
  CommunityService.addMember.mockResolvedValue({ ...publicMember, userId: null });
  const response = await request(app)
    .post('/api/v1/communities/1/members')
    .send({
      displayName: { th: 'ป๊อก' },
      occupation: { en: 'Weaver' },
      isLeader: true,
      expertise: [{ th: 'ย้อม', en: 'Dyeing' }]
    });
  expect(response.status).toBe(201);
  expect(response.body.data.hasAccount).toBe(false);
  expect(CommunityService.addMember.mock.calls[0][0].data).toEqual({
    profile: {
      displayNameTh: 'ป๊อก',
      occupationEn: 'Weaver',
      isLeader: true,
      expertise: [{ th: 'ย้อม', en: 'Dyeing' }]
    }
  });
});

test('a profile-only head, or a profile with no name, is a 400', async () => {
  for (const body of [
    { role: 'head', displayName: { th: 'ป๊อก' } },
    { occupation: { th: 'ช่าง' } },
    { displayName: { th: '', en: null } },
    {}
  ]) {
    const response = await request(app).post('/api/v1/communities/1/members').send(body);
    expect(response.status).toBe(400);
  }
  expect(CommunityService.addMember).not.toHaveBeenCalled();
});

test('a body that mixes the email and profile forms is a 400', async () => {
  for (const body of [
    { email: 'bad', displayName: { th: 'ป๊อก' } },
    { email: 'a@example.com', displayName: { th: 'ป๊อก' } },
    { email: 'a@example.com', isLeader: true },
    { email: 'a@example.com', occupation: { th: 'ช่าง' }, expertise: [] }
  ]) {
    const response = await request(app).post('/api/v1/communities/1/members').send(body);
    expect(response.status).toBe(400);
  }
  expect(CommunityService.addMember).not.toHaveBeenCalled();
});

test('removing a member passes the member id', async () => {
  CommunityService.removeMember.mockResolvedValue();
  const response = await request(app).delete('/api/v1/communities/1/members/31');
  expect(response.status).toBe(200);
  expect(CommunityService.removeMember.mock.calls[0][0]).toEqual({
    actor: { userId: 4, role: 'user' },
    communityId: 1,
    memberId: 31
  });
});

test('linking an account passes the email and answers with the member', async () => {
  CommunityService.linkMemberAccount.mockResolvedValue({ ...publicMember, email: undefined });
  const response = await request(app)
    .put('/api/v1/communities/1/members/31/account')
    .send({ email: 'Person@Example.com' });
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body.data).not.toHaveProperty('email');
  expect(CommunityService.linkMemberAccount.mock.calls[0][0]).toEqual({
    actor: { userId: 4, role: 'user' },
    communityId: 1,
    memberId: 31,
    email: 'person@example.com'
  });
  for (const body of [{}, { email: 'not-an-email' }]) {
    const bad = await request(app).put('/api/v1/communities/1/members/31/account').send(body);
    expect(bad.status).toBe(400);
  }
});

test('unlinking answers with the member, or with nothing when the row was deleted', async () => {
  CommunityService.unlinkMemberAccount.mockResolvedValue({ ...publicMember, userId: null });
  const kept = await request(app).delete('/api/v1/communities/1/members/31/account');
  expect(kept.status).toBe(200);
  expect(kept.body.data.hasAccount).toBe(false);
  expect(CommunityService.unlinkMemberAccount.mock.calls[0][0]).toEqual({
    actor: { userId: 4, role: 'user' },
    communityId: 1,
    memberId: 31
  });
  CommunityService.unlinkMemberAccount.mockResolvedValue(null);
  const deleted = await request(app).delete('/api/v1/communities/1/members/31/account');
  expect(deleted.status).toBe(200);
  expect(deleted.body.data).toBeNull();
});

test('email lookups share the per-head quota across adding and linking; profiles are free', async () => {
  let isolatedApp;
  let isolatedService;
  jest.isolateModules(() => {
    isolatedService = require('../services/CommunityService');
    const isolatedRoutes = require('./communityRoutes');
    const { errorHandler: isolatedErrors } = require('../middleware/errorHandler');
    isolatedApp = express();
    isolatedApp.use(express.json());
    isolatedApp.use('/api/v1/communities', isolatedRoutes);
    isolatedApp.use(isolatedErrors);
  });
  isolatedService.addMember.mockResolvedValue(publicMember);
  isolatedService.linkMemberAccount.mockResolvedValue(publicMember);
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const response = await request(isolatedApp)
      .post('/api/v1/communities/1/members')
      .send({ displayName: { th: 'ป๊อก' } });
    expect(response.status).toBe(201);
  }
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const added = await request(isolatedApp)
      .post('/api/v1/communities/1/members')
      .send({ email: 'a@example.com' });
    expect(added.status).toBe(201);
    const linked = await request(isolatedApp)
      .put('/api/v1/communities/1/members/31/account')
      .send({ email: 'a@example.com' });
    expect(linked.status).toBe(200);
  }
  const limitedLink = await request(isolatedApp)
    .put('/api/v1/communities/1/members/31/account')
    .send({ email: 'a@example.com' });
  expect(limitedLink.status).toBe(429);
  const limitedAdd = await request(isolatedApp)
    .post('/api/v1/communities/1/members')
    .send({ email: 'a@example.com' });
  expect(limitedAdd.status).toBe(429);
  const profile = await request(isolatedApp)
    .post('/api/v1/communities/1/members')
    .send({ displayName: { th: 'ป๊อก' } });
  expect(profile.status).toBe(201);
});

describe('member photos', () => {
  let uploadRoot;
  let originalUploadDir;
  const config = require('../config/env');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64'
  );

  beforeEach(() => {
    originalUploadDir = config.upload.dir;
    uploadRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'netzero-community-routes-'));
    config.upload.dir = uploadRoot;
  });
  afterEach(() => {
    config.upload.dir = originalUploadDir;
    fs.rmSync(uploadRoot, { recursive: true, force: true });
  });

  test('the signed-in preview is served no-store, never publicly cached', async () => {
    const filePath = path.join(uploadRoot, 'photo.png');
    fs.writeFileSync(filePath, png);
    CommunityService.getMemberPhotoForEditor.mockResolvedValue({
      filePath,
      mimetype: 'image/png',
      version: 2
    });
    const response = await request(app).get('/api/v1/communities/1/members/31/photo');
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(CommunityService.getMemberPhotoForEditor.mock.calls[0][0]).toEqual({
      actor: { userId: 4, role: 'user' },
      communityId: 1,
      memberId: 31
    });
  });

  test('a preview with no photo is a 404 JSON that is not cached', async () => {
    const { applicationError } = require('../errors/applicationError');
    CommunityService.getMemberPhotoForEditor.mockRejectedValue(
      applicationError('NOT_FOUND', 'Member has no photo')
    );
    const response = await request(app).get('/api/v1/communities/1/members/31/photo');
    expect(response.status).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  test('a missing file behind the row is a 404 that is not cached', async () => {
    CommunityService.getMemberPhotoForEditor.mockResolvedValue({
      filePath: path.join(uploadRoot, 'gone.png'),
      mimetype: 'image/png',
      version: 1
    });
    const response = await request(app).get('/api/v1/communities/1/members/31/photo');
    expect(response.status).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  test('upload admission runs before the parser stores anything', async () => {
    const { applicationError } = require('../errors/applicationError');
    const { getStagingRoot } = require('../config/uploadRoot');
    CommunityService.authorizeMemberPhotoUpload.mockRejectedValue(
      applicationError('FORBIDDEN', 'Only a head of this community can change member photos')
    );
    const response = await request(app)
      .put('/api/v1/communities/1/members/31/photo')
      .attach('photo', png, { filename: 'a.png', contentType: 'image/png' });
    expect(response.status).toBe(403);
    expect(CommunityService.authorizeMemberPhotoUpload).toHaveBeenCalledWith(
      { actor: { userId: 4, role: 'user' }, communityId: 1, memberId: 31 },
      undefined
    );
    expect(CommunityService.uploadMemberPhoto).not.toHaveBeenCalled();
    expect(fs.existsSync(getStagingRoot()) ? fs.readdirSync(getStagingRoot()) : []).toEqual([]);
  });

  test('uploads the photo field and answers with a versioned URL', async () => {
    CommunityService.authorizeMemberPhotoUpload.mockResolvedValue();
    CommunityService.uploadMemberPhoto.mockImplementation(async ({ file }) => {
      expect(file.fieldname).toBe('photo');
      return {
        member: { ...publicMember, photoImageId: 71, photoVersion: 5 },
        image: { imageId: 71, version: 5 },
        file: { filename: 'person_x.png', size: 68, mimetype: 'image/png' }
      };
    });
    const response = await request(app)
      .put('/api/v1/communities/1/members/31/photo')
      .attach('photo', png, { filename: 'a.png', contentType: 'image/png' });
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.data).toMatchObject({
      memberId: 31,
      filename: 'person_x.png',
      url: 'https://api.example.test/api/v1/communities/1/images/71?v=5',
      version: 5,
      size: 68,
      mimetype: 'image/png'
    });
    expect(response.body.data.member.photo).toEqual({
      url: 'https://api.example.test/api/v1/communities/1/images/71?v=5',
      version: 5
    });
    expect(CommunityService.uploadMemberPhoto.mock.calls[0][0]).toMatchObject({
      actor: { userId: 4, role: 'user' },
      communityId: 1,
      memberId: 31
    });
  });

  test('a second file or a wrong field is a 400 and reaches no service', async () => {
    CommunityService.authorizeMemberPhotoUpload.mockResolvedValue();
    const wrongField = await request(app)
      .put('/api/v1/communities/1/members/31/photo')
      .attach('cover', png, { filename: 'a.png', contentType: 'image/png' });
    expect(wrongField.status).toBe(400);
    const notAnImage = await request(app)
      .put('/api/v1/communities/1/members/31/photo')
      .attach('photo', Buffer.from('text'), { filename: 'a.txt', contentType: 'text/plain' });
    expect(notAnImage.status).toBe(400);
    expect(CommunityService.uploadMemberPhoto).not.toHaveBeenCalled();
  });

  test('upload quota is the shared per-account image budget', async () => {
    const { applicationError } = require('../errors/applicationError');
    let isolatedApp;
    let isolatedService;
    jest.isolateModules(() => {
      isolatedService = require('../services/CommunityService');
      const isolatedRoutes = require('./communityRoutes');
      const { errorHandler: isolatedErrors } = require('../middleware/errorHandler');
      isolatedApp = express();
      isolatedApp.use('/api/v1/communities', isolatedRoutes);
      isolatedApp.use(isolatedErrors);
    });
    isolatedService.authorizeMemberPhotoUpload.mockRejectedValue(
      applicationError('FORBIDDEN', 'Only a head')
    );
    for (let attempt = 0; attempt < 12; attempt += 1) {
      expect(
        (await request(isolatedApp).put('/api/v1/communities/1/members/31/photo')).status
      ).toBe(403);
    }
    expect((await request(isolatedApp).put('/api/v1/communities/1/members/31/photo')).status).toBe(
      429
    );
  });

  test('removing a photo answers with the member', async () => {
    CommunityService.removeMemberPhoto.mockResolvedValue({ ...publicMember, photoImageId: null });
    const response = await request(app).delete('/api/v1/communities/1/members/31/photo');
    expect(response.status).toBe(200);
    expect(response.body.data.photo).toBeNull();
    expect(CommunityService.removeMemberPhoto.mock.calls[0][0]).toEqual({
      actor: { userId: 4, role: 'user' },
      communityId: 1,
      memberId: 31
    });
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
