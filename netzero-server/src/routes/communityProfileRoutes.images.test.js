process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://api.example.test';

// Each test acts as its own account, so the 12-a-minute upload quota of one test never reaches
// another (the quota test below counts its own requests).
let mockUserId = 4;

jest.mock('../middleware/auth', () => ({
  authenticateToken: (req, res, next) => {
    if (req.headers['x-test-anonymous']) {
      return res.status(401).json({ success: false, message: 'Access token required' });
    }
    req.user = { userId: mockUserId, role: req.headers['x-test-role'] || 'user' };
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
  authorizeCommunityImageUpload: jest.fn(),
  uploadCover: jest.fn(),
  uploadGalleryImages: jest.fn(),
  reorderGallery: jest.fn(),
  updateImageAlt: jest.fn(),
  deleteGalleryImage: jest.fn(),
  uploadTimelineImage: jest.fn(),
  removeTimelineImage: jest.fn(),
  uploadVideoThumbnail: jest.fn(),
  removeVideoThumbnail: jest.fn(),
  getPublicImage: jest.fn()
}));

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const request = require('supertest');
const config = require('../config/env');
const Service = require('../services/CommunityProfileService');
const communityProfileRoutes = require('./communityProfileRoutes');
const { errorHandler } = require('../middleware/errorHandler');
const { applicationError } = require('../errors/applicationError');
const { getStagingRoot } = require('../config/uploadRoot');

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.executionContext = { requestId: 'test' };
  next();
});
app.use('/api/v1/communities', communityProfileRoutes);
app.use(errorHandler);

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);
const actor = () => ({ userId: mockUserId, role: 'user' });
let accounts = 0;
const imageRow = (imageId, role, version = 1) => ({
  imageId,
  communityId: 1,
  role,
  displayPosition: role === 'gallery' ? imageId : null,
  width: 800,
  height: 600,
  altTh: null,
  altEn: null,
  version
});
const file = { filename: 'x.png', size: 68, mimetype: 'image/png' };
const url = (imageId, version) =>
  `https://api.example.test/api/v1/communities/1/images/${imageId}?v=${version}`;

let uploadRoot;
let originalUploadDir;
beforeEach(() => {
  jest.resetAllMocks();
  accounts += 1;
  mockUserId = 1000 + accounts;
  originalUploadDir = config.upload.dir;
  uploadRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'netzero-community-image-routes-'));
  config.upload.dir = uploadRoot;
});
afterEach(() => {
  config.upload.dir = originalUploadDir;
  fs.rmSync(uploadRoot, { recursive: true, force: true });
});

const staged = () => (fs.existsSync(getStagingRoot()) ? fs.readdirSync(getStagingRoot()) : []);
const attach = (call, field, count = 1) => {
  let pending = call;
  for (let index = 0; index < count; index += 1) {
    pending = pending.attach(field, png, { filename: `a${index}.png`, contentType: 'image/png' });
  }
  return pending;
};

describe('upload routes', () => {
  const routes = [
    {
      name: 'cover',
      method: 'post',
      path: '/api/v1/communities/1/images/cover',
      field: 'cover',
      role: 'cover',
      service: 'uploadCover',
      owner: undefined
    },
    {
      name: 'gallery',
      method: 'post',
      path: '/api/v1/communities/1/images/gallery',
      field: 'images',
      role: 'gallery',
      service: 'uploadGalleryImages',
      owner: undefined
    },
    {
      name: 'timeline image',
      method: 'put',
      path: '/api/v1/communities/1/timeline/5/image',
      field: 'image',
      role: 'timeline',
      service: 'uploadTimelineImage',
      owner: 5
    },
    {
      name: 'video thumbnail',
      method: 'put',
      path: '/api/v1/communities/1/videos/7/thumbnail',
      field: 'thumbnail',
      role: 'video_thumbnail',
      service: 'uploadVideoThumbnail',
      owner: 7
    }
  ];

  for (const route of routes) {
    describe(route.name, () => {
      const send = (count = 1) =>
        attach(request(app)[route.method](route.path), route.field, count);

      test('admission runs before the parser stores anything', async () => {
        Service.authorizeCommunityImageUpload.mockRejectedValue(
          applicationError('FORBIDDEN', 'Not allowed in this community')
        );
        const response = await send();
        expect(response.status).toBe(403);
        expect(Service.authorizeCommunityImageUpload).toHaveBeenCalledWith(
          { actor: actor(), communityId: 1, role: route.role, ownerId: route.owner },
          { requestId: 'test' }
        );
        expect(Service[route.service]).not.toHaveBeenCalled();
        expect(staged()).toEqual([]);
      });

      test('a wrong field or a file that is not an image is a 400 that reaches no service', async () => {
        Service.authorizeCommunityImageUpload.mockResolvedValue();
        const wrongField = await attach(request(app)[route.method](route.path), 'other');
        expect(wrongField.status).toBe(400);
        const notAnImage = await request(app)
          [route.method](route.path)
          .attach(route.field, Buffer.from('text'), {
            filename: 'a.txt',
            contentType: 'text/plain'
          });
        expect(notAnImage.status).toBe(400);
        expect(Service[route.service]).not.toHaveBeenCalled();
        expect(staged()).toEqual([]);
      });

      test('upload quota is the shared per-account image budget', async () => {
        let isolatedApp;
        let isolatedService;
        jest.isolateModules(() => {
          isolatedService = require('../services/CommunityProfileService');
          const isolatedRoutes = require('./communityProfileRoutes');
          const { errorHandler: isolatedErrors } = require('../middleware/errorHandler');
          isolatedApp = express();
          isolatedApp.use('/api/v1/communities', isolatedRoutes);
          isolatedApp.use(isolatedErrors);
        });
        isolatedService.authorizeCommunityImageUpload.mockRejectedValue(
          applicationError('FORBIDDEN', 'Not allowed')
        );
        for (let attempt = 0; attempt < 12; attempt += 1) {
          expect((await request(isolatedApp)[route.method](route.path)).status).toBe(403);
        }
        expect((await request(isolatedApp)[route.method](route.path)).status).toBe(429);
      });

      test('a signed-out caller is refused before anything runs', async () => {
        const response = await request(app)[route.method](route.path).set('x-test-anonymous', '1');
        expect(response.status).toBe(401);
        expect(Service.authorizeCommunityImageUpload).not.toHaveBeenCalled();
      });
    });
  }

  test('a cover upload answers with the versioned URL of the stored image', async () => {
    Service.authorizeCommunityImageUpload.mockResolvedValue();
    Service.uploadCover.mockImplementation(async ({ files }) => {
      expect(files).toHaveLength(1);
      expect(files[0].fieldname).toBe('cover');
      return { image: imageRow(9, 'cover', 4), file };
    });
    const response = await attach(request(app).post('/api/v1/communities/1/images/cover'), 'cover');
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.data).toMatchObject({
      communityId: 1,
      id: 9,
      filename: 'x.png',
      url: url(9, 4),
      version: 4,
      size: 68,
      mimetype: 'image/png'
    });
    expect(response.body.data.image).toEqual({
      id: 9,
      role: 'cover',
      displayPosition: null,
      url: url(9, 4),
      width: 800,
      height: 600,
      alt: null,
      version: 4
    });
    expect(Service.uploadCover.mock.calls[0][0]).toMatchObject({ actor: actor(), communityId: 1 });
  });

  test('a gallery upload takes up to 10 files and answers with one versioned URL each', async () => {
    Service.authorizeCommunityImageUpload.mockResolvedValue();
    Service.uploadGalleryImages.mockImplementation(async ({ files }) =>
      files.map((_, index) => ({ image: imageRow(20 + index, 'gallery', 1), file }))
    );
    const response = await attach(
      request(app).post('/api/v1/communities/1/images/gallery'),
      'images',
      10
    );
    expect(response.status).toBe(200);
    expect(response.body.data.totalFiles).toBe(10);
    expect(response.body.data.files[0]).toMatchObject({ id: 20, url: url(20, 1), version: 1 });
    expect(response.body.data.files[9].image.displayPosition).toBe(29);
    const tooMany = await attach(
      request(app).post('/api/v1/communities/1/images/gallery'),
      'images',
      11
    );
    expect(tooMany.status).toBe(400);
    expect(Service.uploadGalleryImages).toHaveBeenCalledTimes(1);
    expect(staged()).toEqual([]);
  });

  test('a full gallery is refused at admission with 409, before parsing', async () => {
    Service.authorizeCommunityImageUpload.mockRejectedValue(
      applicationError('CONFLICT', 'A gallery holds at most 60 images')
    );
    const response = await attach(
      request(app).post('/api/v1/communities/1/images/gallery'),
      'images',
      2
    );
    expect(response.status).toBe(409);
    expect(Service.uploadGalleryImages).not.toHaveBeenCalled();
  });

  test('item images answer with the stored image and its item, and removal with the item', async () => {
    Service.authorizeCommunityImageUpload.mockResolvedValue();
    Service.uploadTimelineImage.mockResolvedValue({
      image: imageRow(11, 'timeline', 2),
      file,
      item: { id: 5, periodLabel: '2024', titleTh: 'x', image: imageRow(11, 'timeline', 2) }
    });
    const timeline = await attach(
      request(app).put('/api/v1/communities/1/timeline/5/image'),
      'image'
    );
    expect(timeline.status).toBe(200);
    expect(timeline.body.data).toMatchObject({ url: url(11, 2), version: 2 });
    expect(timeline.body.data.item).toMatchObject({ id: 5, image: { id: 11, url: url(11, 2) } });
    expect(Service.uploadTimelineImage.mock.calls[0][0]).toMatchObject({
      actor: actor(),
      communityId: 1,
      itemId: 5
    });

    Service.uploadVideoThumbnail.mockResolvedValue({
      image: imageRow(12, 'video_thumbnail', 1),
      file,
      item: { id: 7, videoKey: 'dQw4w9WgXcQ', thumbnail: imageRow(12, 'video_thumbnail') }
    });
    const thumbnail = await attach(
      request(app).put('/api/v1/communities/1/videos/7/thumbnail'),
      'thumbnail'
    );
    expect(thumbnail.status).toBe(200);
    expect(thumbnail.body.data.item).toMatchObject({ id: 7, thumbnail: { id: 12 } });
    expect(Service.uploadVideoThumbnail.mock.calls[0][0]).toMatchObject({ videoId: 7 });

    Service.removeTimelineImage.mockResolvedValue({ id: 5, image: null });
    const removed = await request(app).delete('/api/v1/communities/1/timeline/5/image');
    expect(removed.status).toBe(200);
    expect(removed.body.data.image).toBeNull();
    expect(Service.removeTimelineImage).toHaveBeenCalledWith(
      { actor: actor(), communityId: 1, itemId: 5 },
      { requestId: 'test' }
    );
    Service.removeVideoThumbnail.mockResolvedValue({ id: 7, thumbnail: null });
    const removedThumbnail = await request(app).delete('/api/v1/communities/1/videos/7/thumbnail');
    expect(removedThumbnail.status).toBe(200);
    expect(Service.removeVideoThumbnail).toHaveBeenCalledWith(
      { actor: actor(), communityId: 1, videoId: 7 },
      { requestId: 'test' }
    );
  });
});

describe('gallery order, alt text and deletion', () => {
  test('the order body is { imageIds } and the answer is the gallery in order', async () => {
    Service.reorderGallery.mockResolvedValue([imageRow(3, 'gallery'), imageRow(1, 'gallery')]);
    const response = await request(app)
      .put('/api/v1/communities/1/images/gallery/order')
      .send({ imageIds: [3, 1] });
    expect(response.status).toBe(200);
    expect(response.body.count).toBe(2);
    expect(response.body.data.map((image) => image.id)).toEqual([3, 1]);
    expect(Service.reorderGallery).toHaveBeenCalledWith(
      { actor: actor(), communityId: 1, imageIds: [3, 1] },
      { requestId: 'test' }
    );
    for (const body of [{}, { ids: [1] }, { imageIds: 'x' }, { imageIds: [0] }]) {
      expect(
        (await request(app).put('/api/v1/communities/1/images/gallery/order').send(body)).status
      ).toBe(400);
    }
  });

  test('a mismatched order is the service 409', async () => {
    Service.reorderGallery.mockRejectedValue(applicationError('CONFLICT', 'order'));
    expect(
      (
        await request(app)
          .put('/api/v1/communities/1/images/gallery/order')
          .send({ imageIds: [1] })
      ).status
    ).toBe(409);
  });

  test('alt text maps { th, en } to the service fields and null clears both', async () => {
    Service.updateImageAlt.mockResolvedValue({
      ...imageRow(9, 'gallery'),
      altTh: 'ก',
      altEn: null
    });
    const response = await request(app)
      .patch('/api/v1/communities/1/images/9')
      .send({ alt: { th: 'ก', en: '' } });
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ id: 9, alt: { th: 'ก', en: null } });
    expect(Service.updateImageAlt).toHaveBeenLastCalledWith(
      { actor: actor(), communityId: 1, imageId: 9, updates: { altTh: 'ก', altEn: '' } },
      { requestId: 'test' }
    );
    await request(app).patch('/api/v1/communities/1/images/9').send({ alt: null });
    expect(Service.updateImageAlt).toHaveBeenLastCalledWith(
      { actor: actor(), communityId: 1, imageId: 9, updates: { altTh: null, altEn: null } },
      { requestId: 'test' }
    );
    await request(app)
      .patch('/api/v1/communities/1/images/9')
      .send({ alt: { en: 'only' } });
    expect(Service.updateImageAlt).toHaveBeenLastCalledWith(
      { actor: actor(), communityId: 1, imageId: 9, updates: { altEn: 'only' } },
      { requestId: 'test' }
    );
  });

  test('alt text with a control character, too long or missing is a 400', async () => {
    const before = Service.updateImageAlt.mock.calls.length;
    for (const body of [
      {},
      { alt: {} },
      { alt: 'text' },
      { alt: { th: 'a\tb' } },
      { alt: { en: 'a\u0001b' } },
      { alt: { th: 'x'.repeat(256) } }
    ]) {
      const response = await request(app).patch('/api/v1/communities/1/images/9').send(body);
      expect([JSON.stringify(body), response.status]).toEqual([JSON.stringify(body), 400]);
    }
    expect(Service.updateImageAlt.mock.calls.length).toBe(before);
  });

  test('deleting an image goes to the service, and its refusals keep their status', async () => {
    const deleted = await request(app).delete('/api/v1/communities/1/images/9');
    expect(deleted.status).toBe(200);
    expect(Service.deleteGalleryImage).toHaveBeenCalledWith(
      { actor: actor(), communityId: 1, imageId: 9 },
      { requestId: 'test' }
    );
    Service.deleteGalleryImage.mockRejectedValue(applicationError('CONFLICT', 'cover'));
    expect((await request(app).delete('/api/v1/communities/1/images/9')).status).toBe(409);
  });

  test('every signed-in image route needs a token and is never cached', async () => {
    const calls = [
      ['put', '/1/images/gallery/order'],
      ['patch', '/1/images/9'],
      ['delete', '/1/images/9'],
      ['delete', '/1/timeline/5/image'],
      ['delete', '/1/videos/7/thumbnail']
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
});

describe('public image reads', () => {
  let filePath;
  beforeEach(() => {
    filePath = path.join(uploadRoot, 'image.png');
    fs.writeFileSync(filePath, png);
  });

  test('serves the file publicly without a token, with the image headers', async () => {
    Service.getPublicImage.mockResolvedValue({ filePath, mimetype: 'image/png', version: 2 });
    const response = await request(app)
      .get('/api/v1/communities/1/images/9?v=2')
      .set('x-test-anonymous', '1');
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['cache-control']).toBe(
      `public, max-age=${config.cache.imageMaxAgeSeconds}`
    );
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['access-control-allow-origin']).toBe('*');
    expect(response.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(Service.getPublicImage).toHaveBeenCalledWith(
      { communityId: 1, imageId: 9 },
      { requestId: 'test' }
    );
  });

  test('answers a range request with 206', async () => {
    Service.getPublicImage.mockResolvedValue({ filePath, mimetype: 'image/png', version: 1 });
    const response = await request(app)
      .get('/api/v1/communities/1/images/9')
      .set('Range', 'bytes=0-3');
    expect(response.status).toBe(206);
    expect(response.headers['content-range']).toBe(`bytes 0-3/${png.length}`);
    expect(response.body.length).toBe(4);
  });

  test('an image that is not public is a 404 JSON that is not cached', async () => {
    Service.getPublicImage.mockRejectedValue(applicationError('NOT_FOUND', 'Image not found'));
    const response = await request(app).get('/api/v1/communities/1/images/9');
    expect(response.status).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-type']).toMatch(/json/);
  });

  test('a file missing behind the row is a 404 that is not cached', async () => {
    Service.getPublicImage.mockResolvedValue({
      filePath: path.join(uploadRoot, 'gone.png'),
      mimetype: 'image/png',
      version: 1
    });
    const response = await request(app).get('/api/v1/communities/1/images/9');
    expect(response.status).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  test('OPTIONS answers with the image CORS headers and needs no token', async () => {
    const response = await request(app)
      .options('/api/v1/communities/1/images/9')
      .set('x-test-anonymous', '1');
    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe('*');
    expect(response.headers['access-control-allow-methods']).toBe('GET, OPTIONS');
    expect(Service.getPublicImage).not.toHaveBeenCalled();
  });

  test('the version is optional and must be a positive integer; ids must be too', async () => {
    Service.getPublicImage.mockResolvedValue({ filePath, mimetype: 'image/png', version: 1 });
    expect((await request(app).get('/api/v1/communities/1/images/9?v=abc')).status).toBe(400);
    expect((await request(app).get('/api/v1/communities/1/images/9?v=0')).status).toBe(400);
    expect((await request(app).get('/api/v1/communities/1/images/x')).status).toBe(400);
    expect((await request(app).get('/api/v1/communities/1/images/9')).status).toBe(200);
  });
});
