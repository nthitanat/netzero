const assert = require('node:assert/strict');
const { mkdtemp } = require('node:fs/promises');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool
} = require('../support/isolatedMysql.cjs');

const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;

// Children first: every foreign key is RESTRICT.
const CLEAR = [
  'course_lesson_contents',
  'course_lessons',
  'course_sections',
  'course_mini_contents',
  'course_details',
  'course_languages',
  'course_images',
  'courses',
  'course_categories'
];

test(
  'isolated MySQL exercises the course models',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 120000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    const scratch = await mkdtemp('/tmp/netzero-course-models-');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    // Models capture the pool when first loaded, so bind before any model is required.
    bindFixturePool(pool);
    await pool.query(
      'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
        "(1, 'a@example.test', 'x', 'A', 'A', 'user', 1)"
    );
    // Community 1 and 2 are active, 3 is archived.
    await pool.query(
      'INSERT INTO communities (id, slug, name_th, name_en, type, status) VALUES ' +
        "(1, 'alpha', 'อัลฟา', 'Alpha', 'community', 'active')," +
        "(2, 'beta', 'เบตา', 'Beta', 'community', 'active')," +
        "(3, 'gamma', 'แกมมา', 'Gamma', 'community', 'archived')"
    );

    const Course = fromMain('src/models/Course');
    const CourseCategory = fromMain('src/models/CourseCategory');
    const CourseImage = fromMain('src/models/CourseImage');
    const CourseCurriculum = fromMain('src/models/CourseCurriculum');
    const CourseMiniContent = fromMain('src/models/CourseMiniContent');

    async function reset() {
      for (const table of CLEAR) await pool.query(`DELETE FROM ${table}`);
    }

    async function category(id, slug, { sortOrder = 0, isPublished = 1 } = {}) {
      await pool.execute(
        'INSERT INTO course_categories (id, slug, name_th, name_en, sort_order, is_published) VALUES (?, ?, ?, ?, ?, ?)',
        [id, slug, `ก-${slug}`, `Name ${slug}`, sortOrder, isPublished]
      );
    }

    async function course(id, categoryId, extra = {}) {
      const row = {
        publicId: `course-${String(id).padStart(3, '0')}`,
        communityId: null,
        deliveryType: 'local',
        level: null,
        isFeatured: 0,
        isPublished: 1,
        sortOrder: 0,
        ...extra
      };
      await pool.execute(
        'INSERT INTO courses (id, public_id, category_id, community_id, delivery_type, title_en, level, ' +
          'is_featured, is_published, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          id,
          row.publicId,
          categoryId,
          row.communityId,
          row.deliveryType,
          `Title ${id}`,
          row.level,
          row.isFeatured,
          row.isPublished,
          row.sortOrder
        ]
      );
      return row.publicId;
    }

    async function image(courseId, role = 'thumbnail') {
      const [result] = await pool.execute(
        'INSERT INTO course_images (course_id, role, relative_path, mime_type, size_bytes) VALUES (?, ?, ?, ?, ?)',
        [courseId, role, `courses/${courseId}/${role}/${role}_${courseId}.png`, 'image/png', 10]
      );
      return result.insertId;
    }

    const ids = (rows) => rows.map((row) => row.publicId);

    await t.test('visibility needs all three parts', async () => {
      await reset();
      await category(1, 'open', { sortOrder: 1 });
      await category(2, 'hidden-category', { sortOrder: 2, isPublished: 0 });
      // One course fails each part of K14 and one passes.
      await course(1, 1);
      await course(2, 1, { isPublished: 0 });
      await course(3, 2);
      await course(4, 1, { communityId: 3 });
      const imageIds = {};
      for (const courseId of [1, 2, 3, 4]) imageIds[courseId] = await image(courseId);

      assert.deepEqual(ids(await Course.listPublic({ limit: 50, offset: 0 })), ['course-001']);
      assert.ok(await Course.findPublicByPublicId('course-001'));
      for (const publicId of ['course-002', 'course-003', 'course-004']) {
        assert.equal(await Course.findPublicByPublicId(publicId), null, publicId);
      }
      const categories = await CourseCategory.listPublicWithCounts({ limit: 50, offset: 0 });
      assert.deepEqual(
        categories.map((row) => [row.slug, row.courseCount]),
        [['open', 1]]
      );
      for (const courseId of [1, 2, 3, 4]) {
        const found = await CourseImage.findPublic({ courseId, imageId: imageIds[courseId] });
        if (courseId === 1) assert.equal(found.imageId, imageIds[1]);
        else assert.equal(found, null, `image of course ${courseId}`);
      }
      // An image id asked through another course is not found either.
      assert.equal(await CourseImage.findPublic({ courseId: 1, imageId: imageIds[2] }), null);

      // A community that is active keeps its course public; archiving it hides the course.
      await course(5, 1, { communityId: 1 });
      assert.ok(await Course.findPublicByPublicId('course-005'));
      await pool.query("UPDATE communities SET status = 'archived' WHERE id = 1");
      assert.equal(await Course.findPublicByPublicId('course-005'), null);
      await pool.query("UPDATE communities SET status = 'active' WHERE id = 1");
    });

    await t.test('categories without public courses are hidden', async () => {
      await reset();
      await category(1, 'with-courses', { sortOrder: 1 });
      await category(2, 'empty', { sortOrder: 2 });
      await category(3, 'only-unpublished', { sortOrder: 3 });
      await category(4, 'only-archived', { sortOrder: 4 });
      await category(5, 'unpublished-category', { sortOrder: 5, isPublished: 0 });
      await course(1, 1);
      await course(2, 1);
      await course(3, 1, { isPublished: 0 });
      await course(4, 3, { isPublished: 0 });
      await course(5, 4, { communityId: 3 });
      await course(6, 5);
      const rows = await CourseCategory.listPublicWithCounts({ limit: 50, offset: 0 });
      assert.deepEqual(
        rows.map((row) => [row.slug, row.courseCount]),
        [['with-courses', 2]]
      );
      assert.deepEqual(Object.keys(rows[0]).sort(), [
        'categoryId',
        'courseCount',
        'descriptionEn',
        'descriptionTh',
        'icon',
        'nameEn',
        'nameTh',
        'slug',
        'sortOrder'
      ]);
    });

    await t.test('categories are ordered by sort_order then id and paged', async () => {
      await reset();
      await category(1, 'later', { sortOrder: 5 });
      await category(2, 'tie-b', { sortOrder: 1 });
      await category(3, 'tie-a', { sortOrder: 1 });
      await category(4, 'first', { sortOrder: 0 });
      for (const [courseId, categoryId] of [[1, 1], [2, 2], [3, 3], [4, 4]]) {
        await course(courseId, categoryId);
      }
      const all = await CourseCategory.listPublicWithCounts({ limit: 50, offset: 0 });
      assert.deepEqual(
        all.map((row) => row.slug),
        ['first', 'tie-b', 'tie-a', 'later']
      );
      const page = await CourseCategory.listPublicWithCounts({ limit: 2, offset: 1 });
      assert.deepEqual(
        page.map((row) => row.slug),
        ['tie-b', 'tie-a']
      );
    });

    await t.test('list order is category order, course order, id', async () => {
      await reset();
      await category(1, 'second', { sortOrder: 2 });
      await category(2, 'first', { sortOrder: 1 });
      await course(1, 1, { sortOrder: 0 });
      await course(2, 2, { sortOrder: 9 });
      await course(3, 2, { sortOrder: 1 });
      await course(4, 2, { sortOrder: 1 });
      await course(5, 1, { sortOrder: 0 });
      const rows = await Course.listPublic({ limit: 50, offset: 0 });
      assert.deepEqual(ids(rows), ['course-003', 'course-004', 'course-002', 'course-001', 'course-005']);
      assert.deepEqual(ids(await Course.listPublic({ limit: 2, offset: 1 })), ['course-004', 'course-002']);
      const first = rows[0];
      assert.equal(first.courseId, 3);
      assert.equal(first.categorySlug, 'first');
      assert.equal(first.categoryNameEn, 'Name first');
      assert.equal(first.categoryNameTh, 'ก-first');
      assert.equal(first.communitySlug, null);
      assert.equal(first.communityNameEn, null);
    });

    await t.test('categories with the same sort order keep their courses together', async () => {
      await reset();
      await category(2, 'tie-b', { sortOrder: 1 });
      await category(3, 'tie-a', { sortOrder: 1 });
      await course(1, 3);
      await course(2, 2);
      await course(3, 3);
      await course(4, 2);
      const rows = await Course.listPublic({ limit: 50, offset: 0 });
      assert.deepEqual(ids(rows), ['course-002', 'course-004', 'course-001', 'course-003']);
    });

    await t.test('filters', async () => {
      await reset();
      await category(1, 'alpha-cat', { sortOrder: 1 });
      await category(2, 'beta-cat', { sortOrder: 2 });
      await course(1, 1, { level: 'beginner', isFeatured: 1 });
      await course(2, 1, { level: 'advanced', communityId: 1 });
      await course(3, 2, { level: 'beginner', communityId: 2, isFeatured: 1 });
      await course(4, 2, { level: 'intermediate' });
      await Course.insertLanguages(1, ['th', 'en']);
      await Course.insertLanguages(2, ['th']);
      await Course.insertLanguages(3, ['en']);
      const list = async (filters) => ids(await Course.listPublic({ limit: 50, offset: 0, ...filters }));

      assert.deepEqual(await list({}), ['course-001', 'course-002', 'course-003', 'course-004']);
      assert.deepEqual(await list({ categorySlug: 'beta-cat' }), ['course-003', 'course-004']);
      assert.deepEqual(await list({ categorySlug: 'nope' }), []);
      assert.deepEqual(await list({ communitySlug: 'alpha' }), ['course-002']);
      assert.deepEqual(await list({ level: 'beginner' }), ['course-001', 'course-003']);
      assert.deepEqual(await list({ featured: true }), ['course-001', 'course-003']);
      assert.deepEqual(await list({ featured: false }), ['course-002', 'course-004']);
      assert.deepEqual(await list({ language: 'th' }), ['course-001', 'course-002']);
      assert.deepEqual(await list({ language: 'en' }), ['course-001', 'course-003']);
      assert.deepEqual(await list({ cuOnly: true }), ['course-001', 'course-004']);
      assert.deepEqual(await list({ cuOnly: false }), ['course-001', 'course-002', 'course-003', 'course-004']);
      assert.deepEqual(
        await list({ categorySlug: 'beta-cat', level: 'beginner', featured: true, language: 'en' }),
        ['course-003']
      );
      assert.deepEqual(await list({ communitySlug: 'alpha', cuOnly: true }), []);

      const withCommunity = (await Course.listPublic({ limit: 50, offset: 0, communitySlug: 'beta' }))[0];
      assert.equal(withCommunity.communitySlug, 'beta');
      assert.equal(withCommunity.communityNameEn, 'Beta');
      assert.equal(withCommunity.communityNameTh, 'เบตา');

      assert.deepEqual(await Course.listLanguages([1, 2, 3, 4]), [
        { courseId: 1, languageCode: 'th' },
        { courseId: 1, languageCode: 'en' },
        { courseId: 2, languageCode: 'th' },
        { courseId: 3, languageCode: 'en' }
      ]);
      assert.deepEqual(await Course.listLanguages([]), []);
    });

    await t.test('detail adds every course_details column', async () => {
      await reset();
      await category(1, 'open');
      await course(1, 1);
      await course(2, 1);
      const thumbnailId = await image(1, 'thumbnail');
      const bannerId = await image(1, 'banner');
      await Course.insertDetails({
        courseId: 1,
        thumbnailImageId: thumbnailId,
        bannerImageId: bannerId,
        fullDescriptionTh: 'รายละเอียด',
        fullDescriptionEn: 'Full',
        prerequisitesEn: 'None',
        requirementsTh: 'ไม่มี',
        learningObjectives: ['One', 'Two'],
        instructorNameEn: 'Dr. A',
        instructorTitleEn: 'Professor',
        instructorAffiliation: 'University',
        instructorBioTh: 'ประวัติ',
        instructorLinks: [{ kind: 'website', url: 'https://example.test/a' }],
        hasCertificate: true,
        sourceUrl: 'https://example.test/source',
        introVideoUrl: 'https://example.test/intro',
        introVideoDuration: '3:00',
        introVideoIsExternal: true
      });
      const detail = await Course.findPublicByPublicId('course-001');
      assert.equal(detail.publicId, 'course-001');
      assert.equal(detail.categorySlug, 'open');
      assert.equal(detail.thumbnailImageId, thumbnailId);
      assert.equal(detail.bannerImageId, bannerId);
      assert.equal(detail.fullDescriptionTh, 'รายละเอียด');
      assert.equal(detail.fullDescriptionEn, 'Full');
      assert.equal(detail.prerequisitesTh, null);
      assert.equal(detail.prerequisitesEn, 'None');
      assert.equal(detail.requirementsTh, 'ไม่มี');
      assert.deepEqual(detail.learningObjectives, ['One', 'Two']);
      assert.equal(detail.instructorNameEn, 'Dr. A');
      assert.equal(detail.instructorTitleEn, 'Professor');
      assert.equal(detail.instructorAffiliation, 'University');
      assert.equal(detail.instructorBioTh, 'ประวัติ');
      assert.deepEqual(detail.instructorLinks, [{ kind: 'website', url: 'https://example.test/a' }]);
      assert.equal(detail.hasCertificate, true);
      assert.equal(detail.sourceUrl, 'https://example.test/source');
      assert.equal(detail.introVideoUrl, 'https://example.test/intro');
      assert.equal(detail.introVideoDuration, '3:00');
      assert.equal(detail.introVideoIsExternal, true);
      // A course without a details row still has a detail, with empty detail fields.
      const bare = await Course.findPublicByPublicId('course-002');
      assert.equal(bare.fullDescriptionEn, null);
      assert.equal(bare.learningObjectives, null);
      assert.equal(bare.hasCertificate, false);
      assert.equal(await Course.findPublicByPublicId('course-999'), null);
    });

    await t.test('images are read in one query', async () => {
      await reset();
      await category(1, 'open');
      await course(1, 1);
      await course(2, 1);
      await course(3, 1);
      await image(1, 'thumbnail');
      await image(1, 'banner');
      await image(2, 'thumbnail');
      await image(3, 'thumbnail');
      const calls = [];
      const tx = {
        execute: (...args) => {
          calls.push(args[0]);
          return pool.execute(...args);
        }
      };
      const rows = await CourseImage.findForCourses([1, 2, 3], { tx });
      assert.equal(calls.length, 1);
      assert.deepEqual(
        rows.map((row) => [row.courseId, row.role]),
        [[1, 'thumbnail'], [1, 'banner'], [2, 'thumbnail'], [3, 'thumbnail']]
      );
      assert.deepEqual(Object.keys(rows[0]).sort(), [
        'altEn',
        'altTh',
        'courseId',
        'displayPosition',
        'height',
        'imageId',
        'mimetype',
        'relativePath',
        'role',
        'size',
        'uploadedBy',
        'version',
        'width'
      ]);
      assert.equal(rows[0].mimetype, 'image/png');
      assert.equal(rows[0].version, 1);
      assert.deepEqual(await CourseImage.findForCourses([]), []);
      assert.equal(calls.length, 1);
    });

    await t.test('unpublished sections, lessons and mini items are left out', async () => {
      await reset();
      await category(1, 'open');
      await course(1, 1);
      await course(2, 1, { deliveryType: 'mini' });
      const section = async (key, sortOrder, isPublished) =>
        (
          await pool.execute(
            'INSERT INTO course_sections (course_id, section_key, title_en, sort_order, is_published) VALUES (1, ?, ?, ?, ?)',
            [key, `Section ${key}`, sortOrder, isPublished]
          )
        )[0].insertId;
      const lesson = (sectionId, key, sortOrder, isPublished, isPreview = 0) =>
        pool.execute(
          'INSERT INTO course_lessons (course_id, section_id, lesson_key, title_en, lesson_type, is_preview, ' +
            'sort_order, is_published) VALUES (1, ?, ?, ?, ?, ?, ?, ?)',
          [sectionId, key, `Lesson ${key}`, 'video', isPreview, sortOrder, isPublished]
        );
      const second = await section('s2', 2, 1);
      const first = await section('s1', 1, 1);
      const hidden = await section('s3', 3, 0);
      await lesson(first, 'l2', 2, 1);
      await lesson(first, 'l1', 1, 1, 1);
      await lesson(first, 'l-draft', 3, 0);
      await lesson(hidden, 'l-in-hidden', 1, 1);
      const sections = await CourseCurriculum.listPublished(1);
      assert.deepEqual(
        sections.map((row) => row.sectionKey),
        ['s1', 's2']
      );
      assert.equal(sections[0].sectionId, first);
      assert.equal(sections[1].sectionId, second);
      assert.deepEqual(
        sections[0].lessons.map((row) => [row.lessonKey, row.isPreview]),
        [['l1', true], ['l2', false]]
      );
      assert.deepEqual(sections[1].lessons, []);
      assert.deepEqual(await CourseCurriculum.listPublished(2), []);

      const item = (position, isPublished) =>
        pool.execute(
          "INSERT INTO course_mini_contents (course_id, position, content_type, body_en, is_published) VALUES (2, ?, 'reading', ?, ?)",
          [position, `Body ${position}`, isPublished]
        );
      await item(3, 1);
      await item(1, 1);
      await item(2, 0);
      const items = await CourseMiniContent.listPublished(2);
      assert.deepEqual(
        items.map((row) => [row.position, row.bodyEn]),
        [[1, 'Body 1'], [3, 'Body 3']]
      );
      assert.deepEqual(await CourseMiniContent.listPublished(1), []);
    });

    await t.test('inserts, lookups and the published child count', async () => {
      await reset();
      const categoryId = await CourseCategory.insert({
        slug: 'energy',
        nameTh: 'พลังงาน',
        nameEn: 'Energy',
        descriptionTh: null,
        descriptionEn: 'About energy',
        icon: 'bolt',
        sortOrder: 3,
        isPublished: true
      });
      assert.deepEqual(await CourseCategory.findBySlugs([]), []);
      const found = await CourseCategory.findBySlugs(['energy', 'missing']);
      assert.equal(found.length, 1);
      assert.equal(found[0].categoryId, categoryId);
      assert.equal(found[0].slug, 'energy');
      assert.equal(found[0].descriptionTh, null);

      const full = await Course.insert({
        publicId: 'course-100',
        categoryId,
        communityId: 1,
        deliveryType: 'local',
        titleTh: 'ไทย',
        titleEn: 'Full',
        level: 'beginner',
        isFeatured: true,
        isPublished: false,
        sortOrder: 4,
        priceAmount: '1500.50',
        currency: 'THB',
        durationHours: 2,
        durationMinutes: 30,
        sessionCount: 5,
        durationLabel: '2.5 hours'
      });
      const mini = await Course.insert({
        publicId: 'course-101',
        categoryId,
        deliveryType: 'mini',
        titleEn: 'Mini',
        isPublished: false
      });
      const map = await Course.findIdsByPublicIds(['course-100', 'course-101', 'course-999']);
      assert.ok(map instanceof Map);
      assert.deepEqual([...map], [['course-100', full], ['course-101', mini]]);
      assert.equal((await Course.findIdsByPublicIds([])).size, 0);

      await Course.insertLanguages(full, ['th', 'en']);
      assert.deepEqual(await Course.listLanguages([full]), [
        { courseId: full, languageCode: 'th' },
        { courseId: full, languageCode: 'en' }
      ]);
      await Course.insertDetails({ courseId: full, fullDescriptionEn: 'Long text' });

      const thumbnailId = await CourseImage.insert({
        courseId: full,
        role: 'thumbnail',
        relativePath: `courses/${full}/thumbnail/thumbnail_x.png`,
        mimetype: 'image/png',
        size: 321,
        width: 40,
        height: 30,
        altTh: null,
        altEn: 'Alt',
        uploadedBy: 1
      });
      const [stored] = await CourseImage.findForCourses([full]);
      assert.equal(stored.imageId, thumbnailId);
      assert.equal(stored.size, 321);
      assert.equal(stored.altEn, 'Alt');
      assert.equal(stored.altTh, null);
      assert.equal(stored.uploadedBy, 1);

      assert.deepEqual(await Course.countPublishedChildren(full), {
        outlineKind: 'curriculum',
        publishedChildren: 0
      });
      assert.deepEqual(await Course.countPublishedChildren(mini), {
        outlineKind: 'mini',
        publishedChildren: 0
      });
      assert.equal(await Course.countPublishedChildren(999999), null);

      const sectionId = await CourseCurriculum.insertSection({
        courseId: full,
        sectionKey: 'section-1',
        titleTh: null,
        titleEn: 'One',
        durationLabel: '1 hour',
        sortOrder: 1,
        isPublished: true
      });
      await CourseCurriculum.insertSection({
        courseId: full,
        sectionKey: 'section-2',
        titleEn: 'Draft',
        sortOrder: 2,
        isPublished: false
      });
      const lessonId = await CourseCurriculum.insertLesson({
        courseId: full,
        sectionId,
        lessonKey: 'lesson-1',
        titleEn: 'Intro',
        lessonType: 'video',
        durationLabel: '5 min',
        isPreview: true,
        sortOrder: 1,
        isPublished: true
      });
      assert.ok(lessonId > 0);
      assert.deepEqual(await Course.countPublishedChildren(full), {
        outlineKind: 'curriculum',
        publishedChildren: 1
      });

      await CourseMiniContent.insert({
        courseId: mini,
        position: 1,
        contentType: 'video',
        videoProvider: 'youtube',
        videoKey: 'dQw4w9WgXcQ',
        durationLabel: '3:30',
        isPublished: true
      });
      await CourseMiniContent.insert({
        courseId: mini,
        position: 2,
        contentType: 'reading',
        bodyTh: 'เนื้อหา',
        isPublished: false
      });
      assert.deepEqual(await Course.countPublishedChildren(mini), {
        outlineKind: 'mini',
        publishedChildren: 1
      });
      const [video] = await CourseMiniContent.listPublished(mini);
      assert.equal(video.videoKey, 'dQw4w9WgXcQ');
      assert.equal(video.videoProvider, 'youtube');
      assert.equal(video.bodyEn, null);

      // The course row reads back as written, and unpublished rows stay out of the public list.
      await pool.query('UPDATE courses SET is_published = 1 WHERE id = ?', [full]);
      const detail = await Course.findPublicByPublicId('course-100');
      assert.equal(detail.communityId, 1);
      assert.equal(detail.communitySlug, 'alpha');
      assert.equal(detail.priceAmount, '1500.50');
      assert.equal(detail.currency, 'THB');
      assert.equal(detail.isFeatured, true);
      assert.equal(detail.durationHours, 2);
      assert.equal(detail.durationMinutes, 30);
      assert.equal(detail.sessionCount, 5);
      assert.equal(detail.durationLabel, '2.5 hours');
      assert.equal(detail.fullDescriptionEn, 'Long text');
      assert.equal(await Course.findPublicByPublicId('course-101'), null);
    });

    await t.test('no course model updates or deletes', async () => {
      for (const name of ['Course', 'CourseCategory', 'CourseImage', 'CourseCurriculum', 'CourseMiniContent']) {
        const exported = Object.keys(fromMain(`src/models/${name}`));
        assert.deepEqual(
          exported.filter((key) => /^(update|delete|remove|set|replace)/i.test(key)),
          [],
          name
        );
      }
    });
  }
);
