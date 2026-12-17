process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://api.example.test';

jest.mock('../middleware/auth', () => ({
  authenticateToken: (req, res, next) => {
    if (req.headers['x-test-anonymous']) {
      return res.status(401).json({ success: false, message: 'Access token required' });
    }
    req.user = { userId: 4, role: req.headers['x-test-role'] || 'user' };
    return next();
  },
  authorizeRoles:
    (...roles) =>
    (req, res, next) =>
      roles.includes(req.user.role)
        ? next()
        : res.status(403).json({ success: false, message: 'Access denied' })
}));
jest.mock('../services/CommunityProfileService', () => ({
  getProfileForEditor: jest.fn(),
  updateProfile: jest.fn(),
  updateGlocalSettings: jest.fn(),
  createTimelineItem: jest.fn(),
  updateTimelineItem: jest.fn(),
  deleteTimelineItem: jest.fn(),
  reorderTimeline: jest.fn(),
  createVideo: jest.fn(),
  updateVideo: jest.fn(),
  deleteVideo: jest.fn(),
  reorderVideos: jest.fn(),
  createLink: jest.fn(),
  updateLink: jest.fn(),
  deleteLink: jest.fn(),
  reorderLinks: jest.fn()
}));

const express = require('express');
const request = require('supertest');
const Service = require('../services/CommunityProfileService');
const communityProfileRoutes = require('./communityProfileRoutes');
const { errorHandler } = require('../middleware/errorHandler');
const { applicationError } = require('../errors/applicationError');

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.executionContext = { requestId: 'test' };
  next();
});
app.use('/api/v1/communities', communityProfileRoutes);
app.use(errorHandler);

const KEY = 'dQw4w9WgXcQ';
const actor = { userId: 4, role: 'user' };
const community = {
  communityId: 1,
  slug: 'alpha',
  nameTh: 'อัลฟา',
  nameEn: 'Alpha',
  status: 'active'
};
const profile = {
  taglineTh: 'สโลแกน',
  taglineEn: null,
  storyTh: null,
  storyEn: 'Story',
  storyDetailsTh: null,
  storyDetailsEn: null,
  scheduleTh: null,
  scheduleEn: null,
  establishedYear: 1999,
  registrationOpen: true,
  glocalStatus: 'draft',
  isFeatured: false,
  glocalOrder: 0,
  version: 3,
  publishedAt: null,
  updatedBy: 4
};
const coverImage = {
  imageId: 9,
  communityId: 1,
  role: 'cover',
  displayPosition: null,
  width: 800,
  height: 600,
  altTh: 'ปก',
  altEn: null,
  version: 2,
  relativePath: 'communities/1/cover/cover_a.jpg'
};
const timelineImage = { ...coverImage, imageId: 11, role: 'timeline', altTh: null, version: 1 };
const timelineItem = {
  id: 5,
  communityId: 1,
  periodLabel: '2024',
  titleTh: 'เริ่ม',
  titleEn: null,
  descriptionTh: null,
  descriptionEn: 'Began',
  imageId: 11,
  image: timelineImage,
  displayPosition: 1
};
const video = {
  id: 7,
  communityId: 1,
  provider: 'youtube',
  videoKey: KEY,
  titleTh: 'วิดีโอ',
  titleEn: null,
  thumbnailImageId: null,
  thumbnail: null,
  displayPosition: 1
};
const link = {
  id: 8,
  communityId: 1,
  kind: 'phone',
  value: '081 234 5678',
  labelTh: null,
  labelEn: 'Call',
  isPublic: false,
  displayPosition: 1
};
const payload = {
  community,
  profile,
  images: [coverImage, timelineImage],
  timeline: [timelineItem],
  videos: [video],
  links: [link]
};

beforeEach(() => jest.resetAllMocks());

const serializedTimelineImage = {
  id: 11,
  url: 'https://api.example.test/api/v1/communities/1/images/11?v=1',
  width: 800,
  height: 600,
  alt: null,
  version: 1
};

test('GET /profile answers with the editor contract, private and uncached', async () => {
  Service.getProfileForEditor.mockResolvedValue(payload);
  const response = await request(app).get('/api/v1/communities/1/profile');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(Service.getProfileForEditor).toHaveBeenCalledWith(
    { actor, communityId: 1 },
    { requestId: 'test' }
  );
  expect(response.body.data).toEqual({
    community: { id: 1, slug: 'alpha', name: { th: 'อัลฟา', en: 'Alpha' }, status: 'active' },
    profile: {
      tagline: { th: 'สโลแกน', en: null },
      story: { th: null, en: 'Story' },
      storyDetails: { th: null, en: null },
      schedule: { th: null, en: null },
      establishedYear: 1999,
      registrationOpen: true,
      glocalStatus: 'draft',
      isFeatured: false,
      glocalOrder: 0,
      version: 3,
      publishedAt: null
    },
    images: [
      {
        id: 9,
        role: 'cover',
        displayPosition: null,
        url: 'https://api.example.test/api/v1/communities/1/images/9?v=2',
        width: 800,
        height: 600,
        alt: { th: 'ปก', en: null },
        version: 2
      },
      {
        id: 11,
        role: 'timeline',
        displayPosition: null,
        url: 'https://api.example.test/api/v1/communities/1/images/11?v=1',
        width: 800,
        height: 600,
        alt: null,
        version: 1
      }
    ],
    timeline: [
      {
        id: 5,
        periodLabel: '2024',
        title: { th: 'เริ่ม', en: null },
        description: { th: null, en: 'Began' },
        image: serializedTimelineImage,
        displayPosition: 1
      }
    ],
    videos: [
      {
        id: 7,
        provider: 'youtube',
        key: KEY,
        title: { th: 'วิดีโอ', en: null },
        thumbnail: null,
        displayPosition: 1
      }
    ],
    links: [
      {
        id: 8,
        kind: 'phone',
        value: '081 234 5678',
        label: { th: null, en: 'Call' },
        isPublic: false,
        displayPosition: 1
      }
    ]
  });
});

test('the page without a profile row serializes its defaults', async () => {
  Service.getProfileForEditor.mockResolvedValue({
    community,
    profile: {
      taglineTh: null,
      taglineEn: null,
      storyTh: null,
      storyEn: null,
      storyDetailsTh: null,
      storyDetailsEn: null,
      scheduleTh: null,
      scheduleEn: null,
      establishedYear: null,
      registrationOpen: false,
      glocalStatus: 'draft',
      publishedAt: null,
      isFeatured: false,
      glocalOrder: 0,
      version: 0
    },
    images: [],
    timeline: [],
    videos: [],
    links: []
  });
  const response = await request(app).get('/api/v1/communities/1/profile');
  expect(response.body.data.profile).toEqual({
    tagline: { th: null, en: null },
    story: { th: null, en: null },
    storyDetails: { th: null, en: null },
    schedule: { th: null, en: null },
    establishedYear: null,
    registrationOpen: false,
    glocalStatus: 'draft',
    isFeatured: false,
    glocalOrder: 0,
    version: 0,
    publishedAt: null
  });
});

test('PATCH /profile maps bilingual fields to the service and needs a version', async () => {
  Service.updateProfile.mockResolvedValue(payload);
  const response = await request(app)
    .patch('/api/v1/communities/1/profile')
    .send({
      version: 3,
      tagline: { th: 'ใหม่' },
      story: { en: 'New story', th: null },
      schedule: null,
      establishedYear: 2001,
      registrationOpen: false
    });
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body.data.profile.version).toBe(3);
  expect(Service.updateProfile).toHaveBeenCalledWith(
    {
      actor,
      communityId: 1,
      version: 3,
      updates: {
        taglineTh: 'ใหม่',
        storyEn: 'New story',
        storyTh: null,
        scheduleTh: null,
        scheduleEn: null,
        establishedYear: 2001,
        registrationOpen: false
      }
    },
    { requestId: 'test' }
  );
});

test('PATCH /profile rejects bad bodies and never reaches the service', async () => {
  for (const body of [
    { tagline: { th: 'x' } },
    { version: 3 },
    { version: -1, tagline: { th: 'x' } },
    { version: 'one', tagline: { th: 'x' } },
    { version: 3, tagline: { th: 'x'.repeat(256) } },
    { version: 3, story: { th: 'x'.repeat(15001) } },
    { version: 3, establishedYear: 'old' },
    { version: 3, registrationOpen: 'maybe' },
    { version: 3, glocalStatus: 'published' },
    { version: 3, isFeatured: true },
    { version: 3, tagline: {} }
  ]) {
    const response = await request(app).patch('/api/v1/communities/1/profile').send(body);
    expect(response.status).toBe(400);
  }
  expect((await request(app).patch('/api/v1/communities/abc/profile').send({})).status).toBe(400);
  expect(Service.updateProfile).not.toHaveBeenCalled();
});

test('a stale version is 409 with the contract message', async () => {
  Service.updateProfile.mockRejectedValue(
    applicationError('CONFLICT', 'This page was changed by someone else')
  );
  const response = await request(app)
    .patch('/api/v1/communities/1/profile')
    .send({ version: 1, tagline: { th: 'x' } });
  expect(response.status).toBe(409);
  expect(response.body.message).toBe('This page was changed by someone else');
});

test('PATCH /glocal passes the Glocal settings and is admin only at the route', async () => {
  const body = { glocalStatus: 'published', isFeatured: true, glocalOrder: 2 };
  const denied = await request(app).patch('/api/v1/communities/1/glocal').send(body);
  expect(denied.status).toBe(403);
  expect(Service.updateGlocalSettings).not.toHaveBeenCalled();
  Service.updateGlocalSettings.mockResolvedValue(payload);
  const response = await request(app)
    .patch('/api/v1/communities/1/glocal')
    .set('x-test-role', 'admin')
    .send(body);
  expect(response.status).toBe(200);
  expect(Service.updateGlocalSettings).toHaveBeenCalledWith(
    { actor: { userId: 4, role: 'admin' }, communityId: 1, ...body },
    { requestId: 'test' }
  );
  for (const bad of [
    {},
    { glocalStatus: 'archived' },
    { glocalOrder: 'first' },
    { isFeatured: 'yes' }
  ]) {
    const rejected = await request(app)
      .patch('/api/v1/communities/1/glocal')
      .set('x-test-role', 'admin')
      .send(bad);
    expect(rejected.status).toBe(400);
  }
});

test('timeline create, update, delete and order', async () => {
  Service.createTimelineItem.mockResolvedValue(timelineItem);
  const created = await request(app)
    .post('/api/v1/communities/1/timeline')
    .send({ periodLabel: '2024', title: { th: 'เริ่ม' }, description: { en: 'Began' } });
  expect(created.status).toBe(201);
  expect(created.body.data.image).toEqual(serializedTimelineImage);
  expect(Service.createTimelineItem).toHaveBeenCalledWith(
    {
      actor,
      communityId: 1,
      data: { periodLabel: '2024', titleTh: 'เริ่ม', descriptionEn: 'Began' }
    },
    { requestId: 'test' }
  );
  for (const bad of [
    {},
    { periodLabel: '2024' },
    { periodLabel: '2024', title: { en: 'only English' } },
    { periodLabel: 'x'.repeat(41), title: { th: 'ก' } },
    { periodLabel: '', title: { th: 'ก' } }
  ]) {
    expect((await request(app).post('/api/v1/communities/1/timeline').send(bad)).status).toBe(400);
  }

  Service.updateTimelineItem.mockResolvedValue(timelineItem);
  const updated = await request(app)
    .patch('/api/v1/communities/1/timeline/5')
    .send({ title: { en: 'Started' }, description: null });
  expect(updated.status).toBe(200);
  expect(Service.updateTimelineItem).toHaveBeenCalledWith(
    {
      actor,
      communityId: 1,
      itemId: 5,
      updates: { titleEn: 'Started', descriptionTh: null, descriptionEn: null }
    },
    { requestId: 'test' }
  );
  expect((await request(app).patch('/api/v1/communities/1/timeline/5').send({})).status).toBe(400);
  expect(
    (await request(app).patch('/api/v1/communities/1/timeline/five').send({ periodLabel: 'x' }))
      .status
  ).toBe(400);

  Service.deleteTimelineItem.mockResolvedValue();
  const deleted = await request(app).delete('/api/v1/communities/1/timeline/5');
  expect(deleted.status).toBe(200);
  expect(deleted.body.success).toBe(true);
  expect(Service.deleteTimelineItem).toHaveBeenCalledWith(
    { actor, communityId: 1, itemId: 5 },
    { requestId: 'test' }
  );

  Service.reorderTimeline.mockResolvedValue([timelineItem]);
  const ordered = await request(app)
    .put('/api/v1/communities/1/timeline/order')
    .send({ ids: [5] });
  expect(ordered.status).toBe(200);
  expect(ordered.body.data).toHaveLength(1);
  expect(Service.reorderTimeline).toHaveBeenCalledWith(
    { actor, communityId: 1, ids: [5] },
    { requestId: 'test' }
  );
  for (const bad of [{}, { ids: 'all' }, { ids: [0] }, { ids: ['a'] }]) {
    expect((await request(app).put('/api/v1/communities/1/timeline/order').send(bad)).status).toBe(
      400
    );
  }
});

test('a reorder that does not match is the service 409, duplicates included', async () => {
  Service.reorderTimeline.mockRejectedValue(
    applicationError('CONFLICT', 'The order must list every timeline item exactly once')
  );
  const response = await request(app)
    .put('/api/v1/communities/1/timeline/order')
    .send({ ids: [5, 5] });
  expect(response.status).toBe(409);
});

test('normalizes YouTube URLs', async () => {
  Service.createVideo.mockResolvedValue(video);
  for (const url of [
    `https://youtu.be/${KEY}`,
    `https://www.youtube.com/watch?v=${KEY}&t=1`,
    `https://www.youtube.com/shorts/${KEY}`,
    `https://www.youtube.com/embed/${KEY}`,
    KEY
  ]) {
    const response = await request(app)
      .post('/api/v1/communities/1/videos')
      .send({ url, title: { th: 'วิดีโอ' } });
    expect(response.status).toBe(201);
  }
  expect(Service.createVideo.mock.calls.map(([input]) => input.data.videoKey)).toEqual(
    Array(5).fill(KEY)
  );
  expect(Service.createVideo.mock.calls[0][0].data).toEqual({ videoKey: KEY, titleTh: 'วิดีโอ' });
  for (const url of [
    'https://vimeo.com/1',
    'https://evil.example/watch?v=' + KEY,
    'nonsense',
    ''
  ]) {
    const response = await request(app)
      .post('/api/v1/communities/1/videos')
      .send({ url, title: { th: 'วิดีโอ' } });
    expect(response.status).toBe(400);
  }
  expect(Service.createVideo).toHaveBeenCalledTimes(5);
  expect((await request(app).post('/api/v1/communities/1/videos').send({ url: KEY })).status).toBe(
    400
  );
});

test('video update, delete and order; the contract shape', async () => {
  Service.updateVideo.mockResolvedValue(video);
  const updated = await request(app)
    .patch('/api/v1/communities/1/videos/7')
    .send({ url: `https://youtu.be/${KEY}`, title: { en: 'Video' } });
  expect(updated.status).toBe(200);
  expect(updated.body.data).toEqual({
    id: 7,
    provider: 'youtube',
    key: KEY,
    title: { th: 'วิดีโอ', en: null },
    thumbnail: null,
    displayPosition: 1
  });
  expect(Service.updateVideo.mock.calls[0][0]).toEqual({
    actor,
    communityId: 1,
    videoId: 7,
    updates: { videoKey: KEY, titleEn: 'Video' }
  });
  expect(
    (
      await request(app)
        .patch('/api/v1/communities/1/videos/7')
        .send({ url: 'https://vimeo.com/1' })
    ).status
  ).toBe(400);
  expect((await request(app).patch('/api/v1/communities/1/videos/7').send({})).status).toBe(400);
  Service.deleteVideo.mockResolvedValue();
  expect((await request(app).delete('/api/v1/communities/1/videos/7')).status).toBe(200);
  Service.reorderVideos.mockResolvedValue([video]);
  const ordered = await request(app)
    .put('/api/v1/communities/1/videos/order')
    .send({ ids: [7] });
  expect(ordered.status).toBe(200);
  expect(Service.reorderVideos.mock.calls[0][0]).toEqual({ actor, communityId: 1, ids: [7] });
});

test('links: web kinds require https, phone and email default private', async () => {
  Service.createLink.mockResolvedValue(link);
  const created = await request(app)
    .post('/api/v1/communities/1/links')
    .send({ kind: 'phone', value: ' 081 234 5678 ', label: { en: 'Call' } });
  expect(created.status).toBe(201);
  // The route leaves the default to the service, which knows the kind rules.
  expect(Service.createLink.mock.calls[0][0].data).toEqual({
    kind: 'phone',
    value: '081 234 5678',
    labelEn: 'Call'
  });
  expect(created.body.data).toEqual({
    id: 8,
    kind: 'phone',
    value: '081 234 5678',
    label: { th: null, en: 'Call' },
    isPublic: false,
    displayPosition: 1
  });
  await request(app)
    .post('/api/v1/communities/1/links')
    .send({ kind: 'website', value: 'https://example.com', isPublic: false });
  expect(Service.createLink.mock.calls[1][0].data).toEqual({
    kind: 'website',
    value: 'https://example.com',
    isPublic: false
  });
  const before = Service.createLink.mock.calls.length;
  for (const bad of [
    { kind: 'website', value: 'http://example.com' },
    { kind: 'website', value: 'https://user:pw@example.com' },
    { kind: 'website', value: 'javascript:alert(1)' },
    { kind: 'phone', value: 'call me' },
    { kind: 'email', value: 'not-an-email' },
    { kind: 'line', value: 'two words' },
    { kind: 'twitter', value: 'https://example.com' },
    { kind: 'website' },
    { value: 'https://example.com' },
    { kind: 'website', value: 'https://example.com', label: { th: 'x'.repeat(101) } },
    { kind: 'website', value: 'https://example.com', isPublic: 'sure' }
  ]) {
    expect((await request(app).post('/api/v1/communities/1/links').send(bad)).status).toBe(400);
  }
  expect(Service.createLink.mock.calls.length).toBe(before);
  for (const good of [
    { kind: 'line', value: '@netzero' },
    { kind: 'line_oa', value: 'https://lin.ee/abc' },
    { kind: 'email', value: 'info@example.com' },
    { kind: 'other', value: 'Ask at the village hall' },
    { kind: 'learn_more', value: 'https://example.com/more' }
  ]) {
    expect((await request(app).post('/api/v1/communities/1/links').send(good)).status).toBe(201);
  }
});

test('link update, delete and order', async () => {
  Service.updateLink.mockResolvedValue(link);
  const updated = await request(app)
    .patch('/api/v1/communities/1/links/8')
    .send({ isPublic: true, label: { th: 'โทร', en: null } });
  expect(updated.status).toBe(200);
  expect(Service.updateLink.mock.calls[0][0]).toEqual({
    actor,
    communityId: 1,
    linkId: 8,
    updates: { isPublic: true, labelTh: 'โทร', labelEn: null }
  });
  // Kind and value are checked together when both change; a lone value waits for the service.
  const mismatch = await request(app)
    .patch('/api/v1/communities/1/links/8')
    .send({ kind: 'website', value: 'http://example.com' });
  expect(mismatch.status).toBe(400);
  expect((await request(app).patch('/api/v1/communities/1/links/8').send({})).status).toBe(400);
  Service.deleteLink.mockResolvedValue();
  expect((await request(app).delete('/api/v1/communities/1/links/8')).status).toBe(200);
  Service.reorderLinks.mockResolvedValue([link]);
  const ordered = await request(app)
    .put('/api/v1/communities/1/links/order')
    .send({ ids: [8] });
  expect(ordered.status).toBe(200);
  expect(Service.reorderLinks.mock.calls[0][0]).toEqual({ actor, communityId: 1, ids: [8] });
});

test('signed out requests are 401 on every route and reach no service', async () => {
  const calls = [
    ['get', '/1/profile'],
    ['patch', '/1/profile'],
    ['patch', '/1/glocal'],
    ['post', '/1/timeline'],
    ['put', '/1/timeline/order'],
    ['patch', '/1/timeline/5'],
    ['delete', '/1/timeline/5'],
    ['post', '/1/videos'],
    ['put', '/1/videos/order'],
    ['patch', '/1/videos/7'],
    ['delete', '/1/videos/7'],
    ['post', '/1/links'],
    ['put', '/1/links/order'],
    ['patch', '/1/links/8'],
    ['delete', '/1/links/8']
  ];
  for (const [method, path] of calls) {
    const response = await request(app)
      [method](`/api/v1/communities${path}`)
      .set('x-test-anonymous', '1')
      .send({});
    expect([method, path, response.status]).toEqual([method, path, 401]);
    expect(response.headers['cache-control']).toBe('no-store');
  }
  for (const fn of Object.values(Service)) expect(fn).not.toHaveBeenCalled();
});

test('service errors keep their status: 403, 404 and 409', async () => {
  for (const [code, status] of [
    ['FORBIDDEN', 403],
    ['NOT_FOUND', 404],
    ['CONFLICT', 409]
  ]) {
    Service.getProfileForEditor.mockRejectedValue(applicationError(code, 'nope'));
    expect((await request(app).get('/api/v1/communities/1/profile')).status).toBe(status);
  }
});

test('control characters in a link value or label are a 400', async () => {
  const before = Service.createLink.mock.calls.length;
  for (const body of [
    { kind: 'other', value: 'java\tscript:alert(1)' },
    { kind: 'other', value: '\u0001javascript:alert(1)' },
    { kind: 'other', value: 'java\nscript:alert(1)' },
    { kind: 'website', value: 'https://example.com', label: { th: 'a\tb' } },
    { kind: 'website', value: 'https://example.com', label: { en: 'a\u0001b' } }
  ]) {
    const response = await request(app).post('/api/v1/communities/1/links').send(body);
    expect([JSON.stringify(body), response.status]).toEqual([JSON.stringify(body), 400]);
  }
  const patched = await request(app)
    .patch('/api/v1/communities/1/links/8')
    .send({ label: { th: 'x\ty' } });
  expect(patched.status).toBe(400);
  const both = await request(app)
    .patch('/api/v1/communities/1/links/8')
    .send({ kind: 'other', value: 'java\tscript:alert(1)' });
  expect(both.status).toBe(400);
  expect(Service.createLink.mock.calls.length).toBe(before);
  expect(Service.updateLink).not.toHaveBeenCalled();
});
