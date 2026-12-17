process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://api.example.test';

jest.mock('../services/GlocalCommunityService', () => ({
  listCommunities: jest.fn(),
  getCommunity: jest.fn()
}));

const express = require('express');
const request = require('supertest');
const GlocalCommunityService = require('../services/GlocalCommunityService');
const glocalCommunityRoutes = require('./glocalCommunityRoutes');
const { errorHandler } = require('../middleware/errorHandler');
const { applicationError } = require('../errors/applicationError');

const app = express();
app.use('/api/v1/glocal/communities', glocalCommunityRoutes);
app.use(errorHandler);

const community = {
  communityId: 7,
  slug: 'dot-dot',
  nameTh: 'ดอทดอท',
  nameEn: null,
  type: 'community',
  region: 'north',
  province: 'Nan'
};
const profile = {
  taglineTh: 'สโลแกน',
  taglineEn: 'Tagline',
  storyTh: 'เรื่อง',
  storyEn: null,
  storyDetailsTh: null,
  storyDetailsEn: null,
  scheduleTh: null,
  scheduleEn: 'Weekends',
  establishedYear: 2010,
  registrationOpen: true,
  isFeatured: true
};
const cover = {
  imageId: 40,
  communityId: 7,
  width: 800,
  height: 600,
  altTh: 'ปก',
  altEn: null,
  version: 3
};
const photo = {
  imageId: 41,
  communityId: 7,
  width: 10,
  height: 12,
  altTh: null,
  altEn: null,
  version: 1
};
const member = (overrides) => ({
  memberId: 1,
  userId: 99,
  communityId: 7,
  role: 'member',
  isLeader: false,
  displayNameTh: 'ป๊อก',
  displayNameEn: null,
  titleTh: 'ประธาน',
  titleEn: null,
  occupationTh: null,
  occupationEn: 'Farmer',
  expertise: [{ th: 'ผัก', en: 'Vegetables' }],
  cuAlumni: null,
  cuDetails: null,
  firstName: 'Account',
  lastName: 'Name',
  isActive: true,
  photo: null,
  ...overrides
});
const detailRow = {
  community,
  profile,
  cover,
  gallery: [{ ...photo, imageId: 50, altTh: 'แกลเลอรี', altEn: 'Gallery' }],
  leaders: [
    member({
      isLeader: true,
      photo,
      cuAlumni: true,
      cuDetails: {
        researchProjects: [{ th: 'งานวิจัย', en: null }],
        collaborations: [],
        advisor: { th: 'อาจารย์', en: 'Advisor' },
        faculty: null,
        major: null,
        graduationYear: 2012
      }
    })
  ],
  members: [member({ memberId: 2, displayNameTh: null, displayNameEn: null })],
  timeline: [
    {
      periodLabel: '2024',
      titleTh: 'เริ่ม',
      titleEn: null,
      descriptionTh: null,
      descriptionEn: null,
      image: null
    }
  ],
  videos: [
    {
      provider: 'youtube',
      videoKey: 'dQw4w9WgXcQ',
      titleTh: 'วิดีโอ',
      titleEn: null,
      thumbnail: photo
    }
  ],
  links: [{ kind: 'website', value: 'https://example.test', labelTh: null, labelEn: 'Site' }]
};

function keysOf(value, found = new Set()) {
  if (Array.isArray(value)) value.forEach((entry) => keysOf(entry, found));
  else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      found.add(key);
      keysOf(entry, found);
    }
  }
  return found;
}

beforeEach(() => jest.clearAllMocks());

test('list items carry the summary fields, a versioned cover and a Thai fallback for English', async () => {
  GlocalCommunityService.listCommunities.mockResolvedValue([
    { community, profile, cover },
    { community: { ...community, communityId: 8, slug: 'second' }, profile, cover: null }
  ]);
  const response = await request(app).get('/api/v1/glocal/communities?limit=2&offset=1');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('public, max-age=60');
  expect(GlocalCommunityService.listCommunities).toHaveBeenCalledWith(
    { filters: { limit: 2, offset: 1 } },
    undefined
  );
  expect(response.body.data[0]).toEqual({
    id: 7,
    slug: 'dot-dot',
    name: { th: 'ดอทดอท', en: 'ดอทดอท' },
    type: 'community',
    region: 'north',
    province: 'Nan',
    tagline: { th: 'สโลแกน', en: 'Tagline' },
    cover: {
      url: 'https://api.example.test/api/v1/communities/7/images/40?v=3',
      width: 800,
      height: 600,
      alt: { th: 'ปก', en: 'ปก' }
    },
    isFeatured: true
  });
  expect(response.body.data[1].cover).toBeNull();
});

test('detail adds the story, gallery, people, timeline, videos and links', async () => {
  GlocalCommunityService.getCommunity.mockResolvedValue(detailRow);
  const response = await request(app).get('/api/v1/glocal/communities/dot-dot');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('public, max-age=60');
  expect(GlocalCommunityService.getCommunity).toHaveBeenCalledWith({ slug: 'dot-dot' }, undefined);
  const data = response.body.data;
  expect(data).toMatchObject({
    id: 7,
    slug: 'dot-dot',
    story: { th: 'เรื่อง', en: 'เรื่อง' },
    storyDetails: { th: '', en: '' },
    schedule: { th: 'Weekends', en: 'Weekends' },
    establishedYear: 2010,
    registrationOpen: true
  });
  expect(data.gallery).toEqual([
    {
      url: 'https://api.example.test/api/v1/communities/7/images/50?v=1',
      width: 10,
      height: 12,
      alt: { th: 'แกลเลอรี', en: 'Gallery' }
    }
  ]);
  expect(data.leaders).toEqual([
    {
      displayName: { th: 'ป๊อก', en: 'ป๊อก' },
      title: { th: 'ประธาน', en: 'ประธาน' },
      occupation: { th: 'Farmer', en: 'Farmer' },
      expertise: [{ th: 'ผัก', en: 'Vegetables' }],
      photo: {
        url: 'https://api.example.test/api/v1/communities/7/images/41?v=1',
        width: 10,
        height: 12,
        alt: null
      },
      cuAlumni: true,
      // Only what Glocal renders: advisor, faculty, major and graduation year stay in the editor.
      cuDetails: {
        researchProjects: [{ th: 'งานวิจัย', en: 'งานวิจัย' }],
        collaborations: []
      }
    }
  ]);
  expect(data.timeline).toEqual([
    {
      period: '2024',
      title: { th: 'เริ่ม', en: 'เริ่ม' },
      description: { th: '', en: '' },
      image: null
    }
  ]);
  expect(data.videos[0]).toEqual({
    provider: 'youtube',
    key: 'dQw4w9WgXcQ',
    title: { th: 'วิดีโอ', en: 'วิดีโอ' },
    thumbnail: {
      url: 'https://api.example.test/api/v1/communities/7/images/41?v=1',
      width: 10,
      height: 12,
      alt: null
    }
  });
  expect(data.links).toEqual([
    { kind: 'website', value: 'https://example.test', label: { th: 'Site', en: 'Site' } }
  ]);
});

test('a member with no display name falls back to the account name only with recorded agreement', async () => {
  GlocalCommunityService.getCommunity.mockResolvedValue({
    ...detailRow,
    members: [
      member({ memberId: 2, displayNameTh: null, displayNameEn: null, glocalConsentAt: '2026-12-01T00:00:00.000Z' }),
      member({ memberId: 3, displayNameTh: null, displayNameEn: null, glocalConsentAt: null })
    ]
  });
  const { data } = (await request(app).get('/api/v1/glocal/communities/dot-dot')).body;
  expect(data.members[0].displayName).toEqual({ th: 'Account Name', en: 'Account Name' });
  // Without it the account name never goes out (the model leaves such a row out altogether).
  expect(data.members[1].displayName).toEqual({ th: '', en: '' });
  expect(data.members[0]).not.toHaveProperty('cuAlumni');
  expect(data.leaders[0].displayName.th).toBe('ป๊อก');
  // A single-language name never pulls in the account name for the other language.
  GlocalCommunityService.getCommunity.mockResolvedValue({
    ...detailRow,
    members: [member({ displayNameTh: null, displayNameEn: 'Pok' })]
  });
  const second = (await request(app).get('/api/v1/glocal/communities/dot-dot')).body.data;
  expect(second.members[0].displayName).toEqual({ th: 'Pok', en: 'Pok' });
});

test('no account fields anywhere in the payload', async () => {
  GlocalCommunityService.getCommunity.mockResolvedValue(detailRow);
  GlocalCommunityService.listCommunities.mockResolvedValue([{ community, profile, cover }]);
  for (const route of ['/api/v1/glocal/communities/dot-dot', '/api/v1/glocal/communities']) {
    const body = (await request(app).get(route)).body;
    const keys = keysOf(body.data);
    for (const forbidden of [
      'userId',
      'email',
      'phone',
      'firstName',
      'lastName',
      'isActive',
      'memberId',
      'role',
      'status',
      'version',
      'uploadedBy'
    ]) {
      expect(keys.has(forbidden)).toBe(false);
    }
  }
});

test('an unknown, draft or archived community is 404 and a malformed slug is 400', async () => {
  GlocalCommunityService.getCommunity.mockRejectedValue(
    applicationError('NOT_FOUND', 'Community not found')
  );
  expect((await request(app).get('/api/v1/glocal/communities/draft-one')).status).toBe(404);
  expect((await request(app).get('/api/v1/glocal/communities/Not%20A%20Slug')).status).toBe(400);
  expect((await request(app).get('/api/v1/glocal/communities?limit=0')).status).toBe(400);
  expect((await request(app).get('/api/v1/glocal/communities?limit=100000')).status).toBe(400);
});
