const express = require('express');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const request = require('supertest');
const sharp = require('sharp');
const config = require('../config/env');
const { createImageUpload } = require('./imageUpload');
const store = require('../adapters/imageFileStore');
const { errorHandler } = require('./errorHandler');
const { applicationError } = require('../errors/applicationError');

let uploadRoot;
let originalUploadDir;
let originalLimit;

beforeEach(async () => {
  originalUploadDir = config.upload.dir;
  originalLimit = config.upload.maxProductRequestBytes;
  uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'netzero-upload-test-'));
  config.upload.dir = uploadRoot;
});

afterEach(async () => {
  config.upload.dir = originalUploadDir;
  config.upload.maxProductRequestBytes = originalLimit;
  await fs.rm(uploadRoot, { recursive: true, force: true });
});

function jpeg() {
  return sharp({ create: { width: 2, height: 2, channels: 3, background: 'blue' } })
    .jpeg()
    .toBuffer();
}

async function stagedNames() {
  return fs.readdir(path.join(uploadRoot, 'staging')).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
}

// The handler commits every staged file, the way a service would: all or nothing.
async function commitAll(req, res) {
  const files = req.files ?? [req.file];
  const committed = [];
  try {
    for (const file of files) {
      committed.push(
        await store.commitImage({ file, directory: 'community/images/1', prefix: 'image_1' })
      );
    }
  } catch (error) {
    await Promise.all(committed.map((image) => store.discardStoredImage(image.storagePath)));
    if (error.code === 'INVALID_IMAGE') throw applicationError('VALIDATION', error.message);
    throw error;
  }
  return res.status(201).json({ committed });
}

function appWith(handler = commitAll, { field = 'images', maxCount = 10 } = {}) {
  const app = express();
  app.post('/upload', createImageUpload({ field, maxCount, handler }));
  app.use(errorHandler);
  return app;
}

test('stages into the staging folder and hands committed files to the handler', async () => {
  const seen = [];
  const app = appWith((req, res) => {
    seen.push(...req.files.map((file) => file.path));
    return commitAll(req, res);
  });
  const response = await request(app)
    .post('/upload')
    .attach('images', await jpeg(), { filename: 'a.jpg', contentType: 'image/jpeg' })
    .attach('images', await jpeg(), { filename: 'b.jpg', contentType: 'image/jpeg' });

  expect(response.status).toBe(201);
  expect(response.body.committed).toHaveLength(2);
  for (const staged of seen) expect(path.dirname(staged)).toBe(path.join(uploadRoot, 'staging'));
  expect(await stagedNames()).toEqual([]);
});

test('one bad file rejects the whole batch', async () => {
  const response = await request(appWith())
    .post('/upload')
    .attach('images', await jpeg(), { filename: 'a.jpg', contentType: 'image/jpeg' })
    .attach('images', await jpeg(), { filename: 'b.jpg', contentType: 'image/jpeg' })
    .attach('images', Buffer.from('this is text'), {
      filename: 'c.jpg',
      contentType: 'image/jpeg'
    });

  expect(response.status).toBe(400);
  expect(await stagedNames()).toEqual([]);
  const stored = await fs.readdir(uploadRoot, { recursive: true, withFileTypes: true });
  expect(stored.filter((entry) => entry.isFile())).toEqual([]);
});

test('a failing handler leaves nothing in staging', async () => {
  const app = appWith(async () => {
    throw new Error('handler failed');
  });
  const response = await request(app)
    .post('/upload')
    .attach('images', await jpeg(), { filename: 'a.jpg', contentType: 'image/jpeg' });
  expect(response.status).toBe(500);
  expect(await stagedNames()).toEqual([]);
});

test('a file with a disallowed type is rejected and nothing stays staged', async () => {
  const response = await request(appWith())
    .post('/upload')
    .attach('images', await jpeg(), { filename: 'a.jpg', contentType: 'image/jpeg' })
    .attach('images', Buffer.from('text'), { filename: 'b.txt', contentType: 'text/plain' });
  expect(response.status).toBe(400);
  expect(response.body.message).toMatch(/Only JPEG, PNG, GIF, and WebP/);
  expect(await stagedNames()).toEqual([]);
});

test('an unexpected field name is a 400 and nothing stays staged', async () => {
  const response = await request(appWith())
    .post('/upload')
    .attach('wrong', await jpeg(), { filename: 'a.jpg', contentType: 'image/jpeg' });
  expect(response.status).toBe(400);
  expect(await stagedNames()).toEqual([]);
});

test('a request over the size limit says so and leaves nothing staged', async () => {
  config.upload.maxProductRequestBytes = 200;
  const response = await request(appWith())
    .post('/upload')
    .attach('images', await jpeg(), { filename: 'a.jpg', contentType: 'image/jpeg' });
  expect(response.status).toBe(413);
  expect(response.body.message).toBe('Upload exceeds the request size limit');
  expect(await stagedNames()).toEqual([]);
});

test('a third concurrent upload is told the service is busy', async () => {
  const release = [];
  const gate = new Promise((resolve) => release.push(resolve));
  const app = appWith(async (req, res) => {
    await gate;
    return commitAll(req, res);
  });
  const server = app.listen(0);
  try {
    const body = await jpeg();
    const send = () =>
      request(server)
        .post('/upload')
        .attach('images', body, { filename: 'a.jpg', contentType: 'image/jpeg' })
        .then((response) => response);
    const first = send();
    const second = send();
    // Let both requests reach the handler gate.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const third = await send();
    expect(third.status).toBe(503);
    expect(third.body.message).toBe('Image uploads are temporarily busy');
    release[0]();
    expect((await first).status).toBe(201);
    expect((await second).status).toBe(201);
  } finally {
    server.close();
  }
  expect(await stagedNames()).toEqual([]);
});
