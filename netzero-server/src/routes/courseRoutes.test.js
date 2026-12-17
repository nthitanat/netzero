const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const request = require('supertest');

jest.mock('../services/CourseService', () => ({ getPublicImage: jest.fn() }));

const config = require('../config/env');
const Service = require('../services/CourseService');
const courseRoutes = require('./courseRoutes');
const { errorHandler } = require('../middleware/errorHandler');
const { applicationError } = require('../errors/applicationError');

const app = express();
app.use((req, res, next) => {
  req.executionContext = { requestId: 'test' };
  next();
});
app.use('/api/v1/courses', courseRoutes);
app.use(errorHandler);

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);

let uploadRoot;
let filePath;
beforeEach(() => {
  jest.resetAllMocks();
  uploadRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'netzero-course-image-routes-'));
  filePath = path.join(uploadRoot, 'image.png');
  fs.writeFileSync(filePath, png);
});
afterEach(() => {
  fs.rmSync(uploadRoot, { recursive: true, force: true });
});

describe('public course image', () => {
  test('serves a public course image', async () => {
    Service.getPublicImage.mockResolvedValue({ filePath, mimetype: 'image/png', version: 2 });
    const response = await request(app).get('/api/v1/courses/1/images/9?v=2');
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['cache-control']).toBe(
      `public, max-age=${config.cache.imageMaxAgeSeconds}`
    );
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['access-control-allow-origin']).toBe('*');
    expect(response.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(Service.getPublicImage).toHaveBeenCalledWith(
      { courseId: 1, imageId: 9 },
      { requestId: 'test' }
    );
  });

  test('HEAD and OPTIONS', async () => {
    Service.getPublicImage.mockResolvedValue({ filePath, mimetype: 'image/png', version: 1 });
    const head = await request(app).head('/api/v1/courses/1/images/9');
    expect(head.status).toBe(200);
    expect(head.headers['content-type']).toBe('image/png');
    expect(head.headers['content-length']).toBe(String(png.length));
    expect(head.text).toBeUndefined();
    Service.getPublicImage.mockClear();
    const options = await request(app).options('/api/v1/courses/1/images/9');
    expect(options.status).toBe(200);
    expect(options.headers['access-control-allow-origin']).toBe('*');
    expect(options.headers['access-control-allow-methods']).toBe('GET, OPTIONS');
    expect(Service.getPublicImage).not.toHaveBeenCalled();
  });

  test('404 JSON with no-store for a hidden course', async () => {
    Service.getPublicImage.mockRejectedValue(applicationError('NOT_FOUND', 'Image not found'));
    const response = await request(app).get('/api/v1/courses/1/images/9');
    expect(response.status).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-type']).toMatch(/json/);
    expect(response.body.success).toBe(false);
  });

  test('a file missing behind the row is a 404 that is not cached', async () => {
    Service.getPublicImage.mockResolvedValue({
      filePath: path.join(uploadRoot, 'gone.png'),
      mimetype: 'image/png',
      version: 1
    });
    const response = await request(app).get('/api/v1/courses/1/images/9');
    expect(response.status).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  test('bad ids are 400', async () => {
    Service.getPublicImage.mockResolvedValue({ filePath, mimetype: 'image/png', version: 1 });
    for (const bad of [
      '/api/v1/courses/1/images/x',
      '/api/v1/courses/x/images/1',
      '/api/v1/courses/0/images/1',
      '/api/v1/courses/1/images/0',
      '/api/v1/courses/1/images/-1',
      '/api/v1/courses/1/images/1.5',
      `/api/v1/courses/${'9'.repeat(16)}/images/1`,
      `/api/v1/courses/1/images/${'9'.repeat(16)}`,
      '/api/v1/courses/1/images/9?v=abc',
      '/api/v1/courses/1/images/9?v=0'
    ]) {
      const response = await request(app).get(bad);
      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
    }
    expect(Service.getPublicImage).not.toHaveBeenCalled();
    expect((await request(app).get('/api/v1/courses/1/images/9')).status).toBe(200);
  });
});
