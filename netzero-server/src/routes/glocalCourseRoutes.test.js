process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://api.example.test';

jest.mock('../services/GlocalCourseService', () => ({
  listCategories: jest.fn(),
  listCourses: jest.fn(),
  getCourse: jest.fn()
}));

const express = require('express');
const request = require('supertest');
const GlocalCourseService = require('../services/GlocalCourseService');
const glocalCourseRoutes = require('./glocalCourseRoutes');
const { errorHandler } = require('../middleware/errorHandler');
const { applicationError } = require('../errors/applicationError');

const app = express();
app.use('/api/v1/glocal', glocalCourseRoutes);
app.use(errorHandler);

const thumbnail = { imageId: 40, courseId: 7, version: 3 };
const fullCourse = {
  courseId: 7,
  publicId: 'course-007',
  deliveryType: 'local',
  titleTh: 'คอร์ส',
  titleEn: null,
  summaryTh: null,
  summaryEn: 'Summary',
  level: 'beginner',
  isFeatured: true,
  priceAmount: '1500.00',
  currency: 'THB',
  rating: '4.5',
  durationHours: 3,
  durationMinutes: null,
  sessionCount: 2,
  durationLabel: null,
  categorySlug: 'sustainability',
  categoryNameTh: 'ความยั่งยืน',
  categoryNameEn: null,
  communitySlug: 'dot-dot',
  communityNameTh: 'ดอทดอท',
  communityNameEn: 'Dot Dot',
  hasCertificate: true,
  learningObjectives: [{ th: 'เป้าหมาย', en: null }, 'Plain objective'],
  languages: ['th', 'en'],
  thumbnail
};

beforeEach(() => jest.clearAllMocks());

test('validates the list query', async () => {
  for (const query of [
    'limit=0',
    'limit=100000',
    'offset=-1',
    'level=expert',
    'language=eng',
    'language=E1',
    'categorySlug=Not%20A%20Slug',
    'communitySlug=a%2Fb',
    'featured=maybe',
    'cuOnly=2'
  ]) {
    const response = await request(app).get(`/api/v1/glocal/courses?${query}`);
    expect([query, response.status]).toEqual([query, 400]);
  }
  expect((await request(app).get('/api/v1/glocal/course-categories?limit=0')).status).toBe(400);
  expect((await request(app).get('/api/v1/glocal/course-categories?offset=-1')).status).toBe(400);
  expect(GlocalCourseService.listCourses).not.toHaveBeenCalled();
  expect(GlocalCourseService.listCategories).not.toHaveBeenCalled();
});

test('passes the validated filters to the service', async () => {
  GlocalCourseService.listCourses.mockResolvedValue([]);
  const response = await request(app).get(
    '/api/v1/glocal/courses?limit=5&offset=2&categorySlug=sustainability&communitySlug=dot-dot' +
      '&level=advanced&featured=true&language=th&cuOnly=false'
  );
  expect(response.status).toBe(200);
  expect(response.body.count).toBe(0);
  expect(GlocalCourseService.listCourses).toHaveBeenCalledWith(
    {
      filters: {
        limit: 5,
        offset: 2,
        categorySlug: 'sustainability',
        communitySlug: 'dot-dot',
        level: 'advanced',
        featured: true,
        language: 'th',
        cuOnly: false
      }
    },
    undefined
  );
});

test('malformed and unknown ids', async () => {
  GlocalCourseService.getCourse.mockRejectedValue(
    applicationError('NOT_FOUND', 'Course not found')
  );
  expect((await request(app).get('/api/v1/glocal/courses/a%2Fb')).status).toBe(400);
  expect((await request(app).get('/api/v1/glocal/courses/..%2F')).status).toBe(400);
  expect((await request(app).get('/api/v1/glocal/courses/' + 'a'.repeat(81))).status).toBe(400);
  expect((await request(app).get('/api/v1/glocal/courses/-bad')).status).toBe(400);
  expect(GlocalCourseService.getCourse).not.toHaveBeenCalled();
  const unknown = await request(app).get('/api/v1/glocal/courses/course-999');
  expect(unknown.status).toBe(404);
  expect(unknown.headers['content-type']).toMatch(/json/);
  expect(unknown.body.success).toBe(false);
  expect(GlocalCourseService.getCourse).toHaveBeenCalledWith({ publicId: 'course-999' }, undefined);
  // 80 characters is the longest accepted ID.
  expect((await request(app).get('/api/v1/glocal/courses/' + 'a'.repeat(80))).status).toBe(404);
});

test('sends the public cache header', async () => {
  GlocalCourseService.listCategories.mockResolvedValue([]);
  GlocalCourseService.listCourses.mockResolvedValue([]);
  GlocalCourseService.getCourse.mockResolvedValue({ ...fullCourse, curriculum: [] });
  for (const route of ['/course-categories', '/courses', '/courses/course-007']) {
    const response = await request(app).get('/api/v1/glocal' + route);
    expect([route, response.status]).toEqual([route, 200]);
    expect(response.headers['cache-control']).toBe('public, max-age=60');
  }
});

test('categories carry text with a fallback, an icon and a count', async () => {
  GlocalCourseService.listCategories.mockResolvedValue([
    {
      categoryId: 1,
      slug: 'sustainability',
      nameTh: 'ความยั่งยืน',
      nameEn: null,
      descriptionTh: null,
      descriptionEn: null,
      icon: 'leaf',
      sortOrder: 1,
      courseCount: 2
    }
  ]);
  const response = await request(app).get('/api/v1/glocal/course-categories?limit=3&offset=1');
  expect(GlocalCourseService.listCategories).toHaveBeenCalledWith(
    { filters: { limit: 3, offset: 1 } },
    undefined
  );
  expect(response.body.count).toBe(1);
  expect(response.body.data).toEqual([
    {
      slug: 'sustainability',
      name: { th: 'ความยั่งยืน', en: 'ความยั่งยืน' },
      description: null,
      icon: 'leaf',
      courseCount: 2
    }
  ]);
});

test('a full course summary follows the contract', async () => {
  GlocalCourseService.listCourses.mockResolvedValue([fullCourse]);
  const response = await request(app).get('/api/v1/glocal/courses');
  expect(response.body.count).toBe(1);
  expect(response.body.data[0]).toEqual({
    id: 'course-007',
    format: 'full',
    category: {
      slug: 'sustainability',
      name: { th: 'ความยั่งยืน', en: 'ความยั่งยืน' }
    },
    community: { slug: 'dot-dot', name: { th: 'ดอทดอท', en: 'Dot Dot' } },
    title: { th: 'คอร์ส', en: 'คอร์ส' },
    description: { th: 'Summary', en: 'Summary' },
    level: 'beginner',
    language: ['th', 'en'],
    price: { amount: 1500, currency: 'THB' },
    featured: true,
    rating: null,
    studentsEnrolled: null,
    thumbnail: 'https://api.example.test/api/v1/courses/7/images/40?v=3',
    duration: { hours: 3, sessions: 2 },
    certificate: true,
    learningObjectives: [
      { th: 'เป้าหมาย', en: 'เป้าหมาย' },
      { th: 'Plain objective', en: 'Plain objective' }
    ]
  });
});

test('a mini course has a label duration, no community and no thumbnail', async () => {
  GlocalCourseService.listCourses.mockResolvedValue([
    {
      ...fullCourse,
      deliveryType: 'mini',
      durationHours: null,
      sessionCount: null,
      durationLabel: '5 min',
      communitySlug: null,
      communityNameTh: null,
      communityNameEn: null,
      priceAmount: null,
      hasCertificate: false,
      learningObjectives: null,
      thumbnail: null
    }
  ]);
  const [item] = (await request(app).get('/api/v1/glocal/courses')).body.data;
  expect(item).toMatchObject({
    format: 'mini',
    community: null,
    thumbnail: null,
    duration: { label: '5 min' },
    price: { amount: null, currency: 'THB' },
    certificate: false,
    learningObjectives: []
  });
});

test('the detail of a full course has a curriculum and no contents', async () => {
  GlocalCourseService.getCourse.mockResolvedValue({
    ...fullCourse,
    fullDescriptionTh: 'ยาว',
    fullDescriptionEn: null,
    prerequisitesTh: null,
    prerequisitesEn: null,
    requirementsTh: null,
    requirementsEn: 'Laptop',
    instructorNameTh: null,
    instructorNameEn: 'Dr. A',
    instructorTitleTh: null,
    instructorTitleEn: 'Professor',
    instructorAffiliation: 'CU',
    instructorBioTh: null,
    instructorBioEn: null,
    instructorLinks: [
      { kind: 'website', url: 'https://example.test/a' },
      { kind: 'website', url: 'http://example.test/plain' },
      { kind: 'email', url: 'mailto:a@example.test' }
    ],
    sourceUrl: 'https://example.test/source',
    introVideoUrl: 'https://example.test/intro',
    introVideoDuration: '1:00',
    introVideoIsExternal: true,
    images: { thumbnail, banner: { imageId: 41, courseId: 7, version: 1 }, videoThumbnails: {} },
    curriculum: [
      {
        sectionId: 3,
        titleTh: 'บท',
        titleEn: null,
        durationLabel: null,
        lessons: [
          {
            lessonId: 9,
            titleTh: null,
            titleEn: 'Lesson',
            lessonType: 'video',
            durationLabel: '4 min',
            isPreview: true
          }
        ]
      }
    ]
  });
  const response = await request(app).get('/api/v1/glocal/courses/course-007');
  const data = response.body.data;
  expect(data).toMatchObject({
    id: 'course-007',
    fullDescription: { th: 'ยาว', en: 'ยาว' },
    prerequisites: null,
    requirements: { th: 'Laptop', en: 'Laptop' },
    instructor: {
      name: { th: 'Dr. A', en: 'Dr. A' },
      title: { th: 'Professor', en: 'Professor' },
      affiliation: 'CU',
      bio: null,
      links: [{ kind: 'website', url: 'https://example.test/a' }]
    },
    banner: 'https://api.example.test/api/v1/courses/7/images/41?v=1',
    thumbnail: 'https://api.example.test/api/v1/courses/7/images/40?v=3',
    sourceUrl: 'https://example.test/source',
    introVideo: { url: 'https://example.test/intro', duration: '1:00', external: true },
    curriculum: [
      {
        sectionId: 3,
        title: { th: 'บท', en: 'บท' },
        duration: null,
        lessons: [
          {
            lessonId: 9,
            title: { th: 'Lesson', en: 'Lesson' },
            type: 'video',
            duration: '4 min',
            isPreview: true
          }
        ]
      }
    ]
  });
  expect(data).not.toHaveProperty('contents');
});

test('the detail of a mini course has contents and no curriculum', async () => {
  GlocalCourseService.getCourse.mockResolvedValue({
    ...fullCourse,
    deliveryType: 'mini',
    durationLabel: '3 min',
    instructorNameTh: null,
    instructorNameEn: null,
    sourceUrl: 'https://u:p@example.test/x',
    introVideoUrl: null,
    images: {
      thumbnail: null,
      banner: null,
      videoThumbnails: { 12: { imageId: 12, courseId: 7, version: 2 } }
    },
    contents: [
      {
        contentType: 'video',
        videoProvider: 'youtube',
        videoKey: 'dQw4w9WgXcQ',
        videoThumbnailImageId: 12,
        durationLabel: '2:00',
        bodyTh: null,
        bodyEn: null
      },
      {
        contentType: 'video',
        videoProvider: 'youtube',
        videoKey: 'abcdefghijk',
        videoThumbnailImageId: null,
        durationLabel: null,
        bodyTh: null,
        bodyEn: null
      },
      {
        contentType: 'reading',
        videoProvider: null,
        videoKey: null,
        videoThumbnailImageId: null,
        durationLabel: null,
        bodyTh: 'อ่าน',
        bodyEn: null
      }
    ]
  });
  const data = (await request(app).get('/api/v1/glocal/courses/course-007')).body.data;
  expect(data.format).toBe('mini');
  expect(data.instructor).toBeNull();
  expect(data.introVideo).toBeNull();
  expect(data.banner).toBeNull();
  // A URL with credentials fails the URL rule and is dropped.
  expect(data.sourceUrl).toBeNull();
  expect(data.contents).toEqual([
    {
      type: 'video',
      provider: 'youtube',
      videoKey: 'dQw4w9WgXcQ',
      duration: '2:00',
      thumbnail: 'https://api.example.test/api/v1/courses/7/images/12?v=2'
    },
    {
      type: 'video',
      provider: 'youtube',
      videoKey: 'abcdefghijk',
      duration: null,
      thumbnail: null
    },
    { type: 'reading', body: { th: 'อ่าน', en: 'อ่าน' } }
  ]);
  expect(data).not.toHaveProperty('curriculum');
});

test('no account fields anywhere in the payload', async () => {
  const keysOf = (value, found = new Set()) => {
    if (Array.isArray(value)) value.forEach((entry) => keysOf(entry, found));
    else if (value && typeof value === 'object') {
      for (const [key, entry] of Object.entries(value)) {
        found.add(key);
        keysOf(entry, found);
      }
    }
    return found;
  };
  GlocalCourseService.listCourses.mockResolvedValue([{ ...fullCourse, uploadedBy: 5, userId: 1 }]);
  GlocalCourseService.getCourse.mockResolvedValue({
    ...fullCourse,
    uploadedBy: 5,
    images: { thumbnail: { ...thumbnail, uploadedBy: 5 }, banner: null, videoThumbnails: {} },
    curriculum: []
  });
  for (const route of ['/courses', '/courses/course-007']) {
    const keys = keysOf((await request(app).get('/api/v1/glocal' + route)).body.data);
    for (const forbidden of ['email', 'phone', 'userId', 'uploadedBy']) {
      expect(keys.has(forbidden)).toBe(false);
    }
  }
});

test('a null price stays null and a zero price stays zero', async () => {
  GlocalCourseService.listCourses.mockResolvedValue([
    { ...fullCourse, priceAmount: null },
    { ...fullCourse, publicId: 'free-one', priceAmount: '0.00' }
  ]);
  const { data } = (await request(app).get('/api/v1/glocal/courses')).body;
  expect(data[0].price).toEqual({ amount: null, currency: 'THB' });
  expect(data[1].price).toEqual({ amount: 0, currency: 'THB' });
});
