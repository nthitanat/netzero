const assert = require('node:assert/strict');
const { mkdir, mkdtemp, writeFile } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool,
  createHttpFixture
} = require('../support/isolatedMysql.cjs');

const mysqld = process.env.NETZERO_TEST_MYSQLD;
// A 1x1 PNG, written to the temporary upload root so a served image is a real 200.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);
const FORBIDDEN_KEYS = ['email', 'phone', 'userId', 'uploadedBy'];
const BASE = 'https://fixture.example.test/netzero-api/api/v1';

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

test(
  'isolated MySQL serves the public Glocal course catalog',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 120000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    process.env.NETZERO_PUBLIC_API_BASE_URL = 'https://fixture.example.test/netzero-api';
    const scratch = await mkdtemp('/tmp/netzero-course-catalog-');
    process.env.UPLOAD_DIR = path.join(scratch, 'uploads');
    await mkdir(process.env.UPLOAD_DIR);
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    bindFixturePool(pool);
    const request = await createHttpFixture(t, scratch, { actors: {}, mounts: [
        ['glocal', 'glocalCourse'],
        ['courses', 'course']
      ]
    });
    const json = async (response) => response.json();

    await pool.query(
      'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
        "(1, 'uploader@example.test', 'x', 'Up', 'Loader', 'admin', 1)"
    );
    // Community 1 and 2 are active (2 is archived later), community 3 is active with a draft page.
    await pool.query(
      'INSERT INTO communities (id, slug, name_th, name_en, type, status) VALUES ' +
        "(1, 'alpha', 'อัลฟา', 'Alpha', 'community', 'active')," +
        "(2, 'beta', 'เบตา', 'Beta', 'community', 'active')," +
        "(3, 'gamma', 'แกมมา', 'Gamma', 'community', 'active')"
    );
    await pool.query(
      "INSERT INTO community_profiles (community_id, glocal_status) VALUES (3, 'draft')"
    );
    await pool.query(
      'INSERT INTO course_categories (id, slug, name_th, name_en, description_th, description_en, ' +
        'icon, sort_order, is_published) VALUES ' +
        "(1, 'sustainability', 'ความยั่งยืน', 'Sustainability', 'คำอธิบาย', 'About it', 'leaf', 1, 1)," +
        "(2, 'languages', 'ภาษา', NULL, NULL, NULL, 'globe', 2, 1)," +
        "(3, 'hidden-category', 'ซ่อน', 'Hidden', NULL, NULL, 'eye', 3, 0)," +
        "(4, 'empty-category', 'ว่าง', 'Empty', NULL, NULL, 'box', 4, 1)"
    );
    const insertCourse = async (row) => {
      const values = {
        community_id: null,
        delivery_type: 'local',
        title_th: null,
        title_en: null,
        summary_th: null,
        summary_en: null,
        level: null,
        is_featured: 0,
        is_published: 1,
        sort_order: 0,
        price_amount: null,
        duration_hours: null,
        duration_minutes: null,
        session_count: null,
        duration_label: null,
        ...row
      };
      const columns = Object.keys(values);
      await pool.execute(
        `INSERT INTO courses (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
        columns.map((column) => values[column])
      );
    };
    const insertImage = async (courseId, role, { version = 1, alt = null } = {}) => {
      const relative = `courses/${courseId}/${role}/${role}_${courseId}_${version}.png`;
      await mkdir(path.dirname(path.join(process.env.UPLOAD_DIR, relative)), { recursive: true });
      await writeFile(path.join(process.env.UPLOAD_DIR, relative), PNG);
      const [{ insertId }] = await pool.execute(
        'INSERT INTO course_images (course_id, role, relative_path, mime_type, size_bytes, alt_th, ' +
          'version, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
        [courseId, role, relative, 'image/png', PNG.length, alt, version]
      );
      return insertId;
    };

    // Course 1: a full course with every detail, a curriculum and a rich image set.
    await insertCourse({
      id: 1,
      public_id: 'full-course-1',
      category_id: 1,
      title_th: 'หลักสูตรเต็ม',
      title_en: 'Full course',
      summary_th: 'สรุป',
      summary_en: 'Summary',
      level: 'beginner',
      is_featured: 1,
      sort_order: 2,
      price_amount: '1500.50',
      rating: '4.5',
      duration_hours: 3,
      session_count: 4
    });
    const thumbnail = await insertImage(1, 'thumbnail', { version: 3, alt: 'ภาพ' });
    const banner = await insertImage(1, 'banner', { version: 2 });
    await pool.execute(
      'INSERT INTO course_details (course_id, thumbnail_image_id, banner_image_id, full_description_th, ' +
        'full_description_en, requirements_en, learning_objectives, instructor_name_th, ' +
        'instructor_name_en, instructor_title_en, instructor_affiliation, instructor_links, ' +
        'has_certificate, source_url, intro_video_url, intro_video_duration, intro_video_is_external) ' +
        'VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 1)',
      [
        thumbnail,
        banner,
        'รายละเอียด',
        'Details',
        'A laptop',
        JSON.stringify([{ th: 'เรียนรู้', en: 'Learn' }, 'Plain']),
        'ดร. เอ',
        'Dr. A',
        'Professor',
        'University',
        JSON.stringify([
          { kind: 'website', url: 'https://example.test/a' },
          { kind: 'website', url: 'http://example.test/not-https' }
        ]),
        'https://example.test/source',
        'https://example.test/intro',
        '2:00'
      ]
    );
    await pool.query(
      "INSERT INTO course_languages (course_id, language_code, sort_order) VALUES (1, 'th', 0), (1, 'en', 1)"
    );
    await pool.query(
      'INSERT INTO course_sections (id, course_id, section_key, title_th, title_en, duration_label, ' +
        'sort_order, is_published) VALUES ' +
        "(11, 1, 'later', 'บทหลัง', 'Later', NULL, 2, 1)," +
        "(10, 1, 'first', 'บทแรก', 'First', '1 hour', 1, 1)," +
        "(12, 1, 'draft', 'ร่าง', 'Draft', NULL, 3, 0)"
    );
    await pool.query(
      'INSERT INTO course_lessons (id, course_id, section_id, lesson_key, title_th, title_en, ' +
        'lesson_type, duration_label, is_preview, sort_order, is_published) VALUES ' +
        "(21, 1, 10, 'l-2', NULL, 'Second lesson', 'reading', NULL, 0, 2, 1)," +
        "(20, 1, 10, 'l-1', 'บทเรียนแรก', 'First lesson', 'video', '10 min', 1, 1, 1)," +
        "(22, 1, 10, 'l-draft', NULL, 'Draft lesson', 'quiz', NULL, 0, 3, 0)," +
        "(23, 1, 11, 'l-3', NULL, 'Quiz', 'quiz', NULL, 0, 1, 1)," +
        "(24, 1, 12, 'l-hidden', NULL, 'Under a draft section', 'video', NULL, 0, 1, 1)"
    );

    // Course 2: a mini course with a video, a reading item and a video thumbnail.
    await insertCourse({
      id: 2,
      public_id: 'mini-course-2',
      category_id: 1,
      delivery_type: 'mini',
      title_en: 'Mini course',
      summary_en: 'A short one',
      sort_order: 1,
      price_amount: '0.00',
      duration_label: '5 min'
    });
    const miniThumbnail = await insertImage(2, 'thumbnail');
    const videoThumbnail = await insertImage(2, 'video_thumbnail', { version: 4 });
    await pool.query("INSERT INTO course_languages (course_id, language_code) VALUES (2, 'en')");
    await pool.execute(
      'INSERT INTO course_mini_contents (course_id, position, content_type, video_provider, video_key, ' +
        'video_thumbnail_image_id, duration_label, body_th, body_en, is_published) VALUES ' +
        "(2, 2, 'reading', NULL, NULL, NULL, NULL, 'อ่านก่อน', NULL, 1)," +
        "(2, 1, 'video', 'youtube', 'dQw4w9WgXcQ', ?, '4:00', NULL, NULL, 1)," +
        "(2, 3, 'reading', NULL, NULL, NULL, NULL, NULL, 'Draft', 0)",
      [videoThumbnail]
    );

    // Course 3: Thai only, no price, owned by an active community, in the second category.
    await insertCourse({
      id: 3,
      public_id: 'thai-only',
      category_id: 2,
      community_id: 1,
      title_th: 'เฉพาะไทย',
      level: 'advanced',
      sort_order: 1
    });
    await pool.query(
      "INSERT INTO course_sections (id, course_id, section_key, title_th, sort_order, is_published) VALUES (30, 3, 's', 'บท', 1, 1)"
    );
    // Course 4: owned by a community whose Glocal page is a draft; it stays public (K14, Q5).
    await insertCourse({
      id: 4,
      public_id: 'draft-community-page',
      category_id: 2,
      community_id: 3,
      title_en: 'Draft page course',
      sort_order: 2
    });
    // Course 5: owned by a community that is archived later in the suite.
    await insertCourse({
      id: 5,
      public_id: 'archived-later',
      category_id: 2,
      community_id: 2,
      title_en: 'Soon hidden',
      sort_order: 3
    });
    const hiddenImage = await insertImage(5, 'thumbnail');
    // Hidden by their own flags: an unpublished course, and a course in an unpublished category.
    await insertCourse({ id: 6, public_id: 'unpublished', category_id: 1, is_published: 0, title_en: 'x' });
    await insertCourse({ id: 7, public_id: 'hidden-cat-course', category_id: 3, title_en: 'x' });
    const unpublishedImage = await insertImage(6, 'thumbnail');
    const hiddenCategoryImage = await insertImage(7, 'banner');

    await t.test('lists categories with counts', async () => {
      const response = await request('glocal/course-categories');
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'public, max-age=60');
      const body = await json(response);
      assert.equal(body.count, 2);
      assert.deepEqual(body.data, [
        {
          slug: 'sustainability',
          name: { th: 'ความยั่งยืน', en: 'Sustainability' },
          description: { th: 'คำอธิบาย', en: 'About it' },
          icon: 'leaf',
          courseCount: 2
        },
        {
          slug: 'languages',
          name: { th: 'ภาษา', en: 'ภาษา' },
          description: null,
          icon: 'globe',
          courseCount: 3
        }
      ]);
      const page = await json(await request('glocal/course-categories?limit=1&offset=1'));
      assert.deepEqual(
        page.data.map((item) => item.slug),
        ['languages']
      );
      assert.equal(page.count, 1);
    });

    await t.test('lists published courses in order', async () => {
      const response = await request('glocal/courses');
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'public, max-age=60');
      const body = await json(response);
      assert.deepEqual(
        body.data.map((item) => item.id),
        ['mini-course-2', 'full-course-1', 'thai-only', 'draft-community-page', 'archived-later']
      );
      assert.equal(body.count, 5);
      const full = body.data[1];
      assert.deepEqual(full, {
        id: 'full-course-1',
        format: 'full',
        category: { slug: 'sustainability', name: { th: 'ความยั่งยืน', en: 'Sustainability' } },
        community: null,
        title: { th: 'หลักสูตรเต็ม', en: 'Full course' },
        description: { th: 'สรุป', en: 'Summary' },
        level: 'beginner',
        language: ['th', 'en'],
        price: { amount: 1500.5, currency: 'THB' },
        featured: true,
        rating: null,
        studentsEnrolled: null,
        thumbnail: `${BASE}/courses/1/images/${thumbnail}?v=3`,
        duration: { hours: 3, sessions: 4 },
        certificate: true,
        learningObjectives: [
          { th: 'เรียนรู้', en: 'Learn' },
          { th: 'Plain', en: 'Plain' }
        ]
      });
      const mini = body.data[0];
      assert.equal(mini.format, 'mini');
      assert.deepEqual(mini.duration, { label: '5 min' });
      assert.equal(mini.thumbnail, `${BASE}/courses/2/images/${miniThumbnail}?v=1`);
      assert.deepEqual(mini.language, ['en']);
      assert.equal(mini.level, null);
      assert.equal(mini.certificate, false);
      assert.deepEqual(mini.learningObjectives, []);
      assert.equal(body.data[2].community.slug, 'alpha');
      assert.deepEqual(body.data[2].community.name, { th: 'อัลฟา', en: 'Alpha' });

      const filtered = async (query) =>
        (await json(await request('glocal/courses?' + query))).data.map((item) => item.id);
      assert.deepEqual(await filtered('categorySlug=languages'), [
        'thai-only',
        'draft-community-page',
        'archived-later'
      ]);
      assert.deepEqual(await filtered('level=advanced'), ['thai-only']);
      assert.deepEqual(await filtered('featured=true'), ['full-course-1']);
      assert.deepEqual(await filtered('language=en'), ['mini-course-2', 'full-course-1']);
      assert.deepEqual(await filtered('communitySlug=alpha'), ['thai-only']);
      assert.deepEqual(await filtered('cuOnly=true'), ['mini-course-2', 'full-course-1']);
      assert.deepEqual(await filtered('limit=2&offset=1'), ['full-course-1', 'thai-only']);
      assert.deepEqual(await filtered('categorySlug=nothing-here'), []);
    });

    await t.test('detail of a full course has curriculum and no contents', async () => {
      const response = await request('glocal/courses/full-course-1');
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'public, max-age=60');
      const { data } = await json(response);
      assert.equal(data.id, 'full-course-1');
      assert.equal(data.format, 'full');
      assert.equal('contents' in data, false);
      assert.deepEqual(data.curriculum, [
        {
          sectionId: 10,
          title: { th: 'บทแรก', en: 'First' },
          duration: '1 hour',
          lessons: [
            {
              lessonId: 20,
              title: { th: 'บทเรียนแรก', en: 'First lesson' },
              type: 'video',
              duration: '10 min',
              isPreview: true
            },
            {
              lessonId: 21,
              title: { th: 'Second lesson', en: 'Second lesson' },
              type: 'reading',
              duration: null,
              isPreview: false
            }
          ]
        },
        {
          sectionId: 11,
          title: { th: 'บทหลัง', en: 'Later' },
          duration: null,
          lessons: [
            {
              lessonId: 23,
              title: { th: 'Quiz', en: 'Quiz' },
              type: 'quiz',
              duration: null,
              isPreview: false
            }
          ]
        }
      ]);
      assert.deepEqual(data.fullDescription, { th: 'รายละเอียด', en: 'Details' });
      assert.equal(data.prerequisites, null);
      assert.deepEqual(data.requirements, { th: 'A laptop', en: 'A laptop' });
      assert.deepEqual(data.instructor, {
        name: { th: 'ดร. เอ', en: 'Dr. A' },
        title: { th: 'Professor', en: 'Professor' },
        affiliation: 'University',
        bio: null,
        // The http link fails the URL rule and is not published.
        links: [{ kind: 'website', url: 'https://example.test/a' }]
      });
      assert.equal(data.banner, `${BASE}/courses/1/images/${banner}?v=2`);
      assert.equal(data.thumbnail, `${BASE}/courses/1/images/${thumbnail}?v=3`);
      assert.equal(data.sourceUrl, 'https://example.test/source');
      assert.deepEqual(data.introVideo, {
        url: 'https://example.test/intro',
        duration: '2:00',
        external: true
      });
      assert.equal(data.rating, null);
      assert.equal(data.studentsEnrolled, null);
    });

    await t.test('detail of a mini course has contents and no curriculum', async () => {
      const { data } = await json(await request('glocal/courses/mini-course-2'));
      assert.equal(data.format, 'mini');
      assert.equal('curriculum' in data, false);
      assert.deepEqual(data.contents, [
        {
          type: 'video',
          provider: 'youtube',
          videoKey: 'dQw4w9WgXcQ',
          duration: '4:00',
          thumbnail: `${BASE}/courses/2/images/${videoThumbnail}?v=4`
        },
        { type: 'reading', body: { th: 'อ่านก่อน', en: 'อ่านก่อน' } }
      ]);
      assert.equal(data.instructor, null);
      assert.equal(data.introVideo, null);
      assert.equal(data.banner, null);
      assert.equal(data.sourceUrl, null);
      assert.equal(data.fullDescription, null);
    });

    await t.test('price is a number', async () => {
      const { data } = await json(await request('glocal/courses'));
      for (const item of data) {
        // Only the two courses with a stored price have a number; the rest have none.
        const priced = ['full-course-1', 'mini-course-2'].includes(item.id);
        assert.equal(typeof item.price.amount, priced ? 'number' : 'object', item.id);
        if (!priced) assert.equal(item.price.amount, null, item.id);
        assert.equal(item.price.currency, 'THB');
      }
      assert.equal(data.find((item) => item.id === 'full-course-1').price.amount, 1500.5);
      assert.equal(data.find((item) => item.id === 'mini-course-2').price.amount, 0);
      // A course with no stored price stays null (Glocal drops it); it never reads as free.
      assert.deepEqual(data.find((item) => item.id === 'thai-only').price, {
        amount: null,
        currency: 'THB'
      });
    });

    await t.test('empty text is null and falls back', async () => {
      const { data } = await json(await request('glocal/courses/thai-only'));
      assert.deepEqual(data.title, { th: 'เฉพาะไทย', en: 'เฉพาะไทย' });
      assert.deepEqual(data.description, { th: '', en: '' });
      assert.equal(data.fullDescription, null);
      assert.equal(data.instructor, null);
      assert.equal(data.thumbnail, null);
      assert.deepEqual(data.language, []);
      assert.deepEqual(data.duration, {});
      assert.deepEqual(data.curriculum[0].title, { th: 'บท', en: 'บท' });
      const english = await json(await request('glocal/courses/draft-community-page'));
      assert.deepEqual(english.data.title, { th: 'Draft page course', en: 'Draft page course' });
      const categories = (await json(await request('glocal/course-categories'))).data;
      assert.equal(categories[1].description, null);
    });

    await t.test('malformed and unknown ids', async () => {
      for (const id of ['..%2F', 'a%2Fb', 'a'.repeat(200), 'a'.repeat(81), '-bad', 'bad-', 'a--b']) {
        const response = await request('glocal/courses/' + id);
        assert.equal(response.status, 400, id);
        assert.equal((await json(response)).success, false);
      }
      for (const id of ['course-999', 'unpublished', 'hidden-cat-course', 'a'.repeat(80)]) {
        const response = await request('glocal/courses/' + id);
        assert.equal(response.status, 404, id);
        assert.match(response.headers.get('content-type'), /json/);
      }
      assert.equal((await request('glocal/courses?level=expert')).status, 400);
      assert.equal((await request('glocal/courses?limit=0')).status, 400);
    });

    await t.test('draft community page does not hide the course', async () => {
      const response = await request('glocal/courses/draft-community-page');
      assert.equal(response.status, 200);
      const { data } = await json(response);
      assert.deepEqual(data.community, { slug: 'gamma', name: { th: 'แกมมา', en: 'Gamma' } });
    });

    await t.test('no account fields', async () => {
      const payloads = [
        await json(await request('glocal/course-categories')),
        await json(await request('glocal/courses')),
        await json(await request('glocal/courses/full-course-1')),
        await json(await request('glocal/courses/mini-course-2')),
        await json(await request('glocal/courses/thai-only'))
      ];
      for (const payload of payloads) {
        const keys = keysOf(payload.data);
        for (const forbidden of FORBIDDEN_KEYS) assert.equal(keys.has(forbidden), false, forbidden);
      }
      // The fixture really stored an uploader, so the check above is meaningful.
      const [[{ uploaded }]] = await pool.query(
        'SELECT COUNT(*) AS uploaded FROM course_images WHERE uploaded_by IS NOT NULL'
      );
      assert.ok(uploaded > 0);
    });

    await t.test('image of an unpublished course or category is 404', async () => {
      // A public course serves its file; the same route hides the others like a missing image.
      const served = await request(`courses/1/images/${thumbnail}?v=3`);
      assert.equal(served.status, 200);
      assert.equal(served.headers.get('content-type'), 'image/png');
      assert.match(served.headers.get('cache-control'), /^public, max-age=/);
      assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
      assert.deepEqual(Buffer.from(await served.arrayBuffer()), PNG);
      assert.equal((await request(`courses/1/images/${thumbnail}`, { method: 'HEAD' })).status, 200);
      for (const [courseId, imageId] of [
        [6, unpublishedImage],
        [7, hiddenCategoryImage],
        // Another course's image, an unknown image and an unknown course look the same.
        [2, thumbnail],
        [1, 999999],
        [999, thumbnail]
      ]) {
        const response = await request(`courses/${courseId}/images/${imageId}`);
        assert.equal(response.status, 404, `${courseId}/${imageId}`);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.match(response.headers.get('content-type'), /json/);
        assert.equal((await json(response)).success, false);
      }
    });

    await t.test('image of an archived community course is 404', async () => {
      const route = `courses/5/images/${hiddenImage}`;
      assert.equal((await request(route)).status, 200);
      await pool.query("UPDATE communities SET status = 'archived' WHERE id = 2");
      const hidden = await request(route);
      assert.equal(hidden.status, 404);
      assert.equal(hidden.headers.get('cache-control'), 'no-store');
      assert.match(hidden.headers.get('content-type'), /json/);
      // Restored for the next test, which archives the community itself.
      await pool.query("UPDATE communities SET status = 'active' WHERE id = 2");
      assert.equal((await request(route)).status, 200);
    });

    await t.test('archived community hides the course', async () => {
      assert.ok(hiddenImage > 0);
      const before = await json(await request('glocal/course-categories'));
      assert.equal(before.data[1].courseCount, 3);
      await pool.query("UPDATE communities SET status = 'archived' WHERE id = 2");
      const list = await json(await request('glocal/courses'));
      assert.equal(
        list.data.some((item) => item.id === 'archived-later'),
        false
      );
      assert.equal(list.count, 4);
      const detail = await request('glocal/courses/archived-later');
      assert.equal(detail.status, 404);
      assert.match(detail.headers.get('content-type'), /json/);
      const after = await json(await request('glocal/course-categories'));
      assert.equal(after.data[1].courseCount, 2);
      assert.equal(after.data[0].courseCount, 2);
      // Archiving the owner of every course in a category removes the category too.
      await pool.query("UPDATE communities SET status = 'archived' WHERE id IN (1, 3)");
      const emptied = await json(await request('glocal/course-categories'));
      assert.deepEqual(
        emptied.data.map((item) => item.slug),
        ['sustainability']
      );
    });
  }
);
