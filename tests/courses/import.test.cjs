const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile
} = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool
} = require('../support/isolatedMysql.cjs');

const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;
const FIXTURE = path.join(__dirname, 'fixtures/glocal');
const CATEGORIES = path.join(__dirname, 'fixtures/categories.json');
const COURSES_JSON = 'src/lib/catalog/data/courses.json';
const ADMIN = 3;
const MEMBER = 4;
const RETIRED_ADMIN = 5;

const COURSE_TABLES = [
  'course_categories',
  'courses',
  'course_images',
  'course_details',
  'course_languages',
  'course_sections',
  'course_lessons',
  'course_lesson_contents',
  'course_mini_contents'
];
// A statement the insert-only import must never send (M2).
const FORBIDDEN_STATEMENT =
  /^\s*(UPDATE|DELETE|REPLACE|TRUNCATE|DROP|ALTER|RENAME\s+TABLE|INSERT\b[^;]*ON DUPLICATE)/i;
const STORED_PATH =
  /^courses\/\d+\/(thumbnail|banner)\/\1_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$/;

// Every file under `directory` as path:size:inode, so a replaced or rewritten file shows up.
async function listFiles(directory, prefix = '') {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const found = [];
  for (const entry of entries) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await listFiles(path.join(directory, entry.name), relative)));
    } else {
      const stats = await stat(path.join(directory, entry.name));
      found.push(`${relative}:${stats.size}:${stats.ino}`);
    }
  }
  return found.sort();
}

test(
  'isolated MySQL runs the Glocal course import',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 240000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    const scratch = await mkdtemp('/tmp/netzero-course-import-');
    process.env.UPLOAD_DIR = path.join(scratch, 'uploads');
    await mkdir(process.env.UPLOAD_DIR);
    const uploadRoot = process.env.UPLOAD_DIR;
    const stagingRoot = path.join(uploadRoot, 'staging');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    bindFixturePool(pool);

    // Every statement either runner sends is recorded. `control.fail` makes one matching
    // statement throw inside its transaction: the one after `skip` earlier matches, with `error`
    // or a plain forced failure. The runners are wrapped before the service loads, because the
    // service keeps the runner it finds at load.
    const database = fromMain('src/config/database');
    const statements = [];
    const control = { fail: null };
    function spy(tx) {
      const record =
        (method) =>
        async (sql, ...rest) => {
          const text = typeof sql === 'string' ? sql : sql.sql;
          statements.push(text);
          const fail = control.fail;
          if (fail && fail.pattern.test(text)) {
            if (fail.skip > 0) fail.skip -= 1;
            else {
              control.fail = null;
              throw fail.error ?? new Error('forced failure');
            }
          }
          return tx[method](sql, ...rest);
        };
      return { ...tx, execute: record('execute'), query: record('query') };
    }
    const runTransaction = database.withTransaction;
    const runRead = database.withDatabaseRead;
    database.withTransaction = (operation, context) =>
      runTransaction((tx) => operation(spy(tx)), context);
    database.withDatabaseRead = (operation, context) =>
      runRead((tx) => operation(spy(tx)), context);

    await pool.query(
      'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
        `(${ADMIN}, 'admin@example.test', 'x', 'Ad', 'Min', 'admin', 1),` +
        `(${MEMBER}, 'member@example.test', 'x', 'Mem', 'Ber', 'user', 1),` +
        `(${RETIRED_ADMIN}, 'retired@example.test', 'x', 'Re', 'Tired', 'admin', 0)`
    );
    await pool.query(
      'INSERT INTO communities (id, slug, name_th, name_en, type, status) VALUES ' +
        "(1, 'dot-dot-cafe-community', 'ดอทดอท', 'DOT DOT', 'community', 'active')"
    );

    // The script reads the runners at load, so it is required after they are wrapped.
    const { runImport, exitCodeFor, formatReport } = fromMain('scripts/importGlocalCourses');

    // A private copy of the fixture; `change` edits its course list before the run.
    let copies = 0;
    async function source(change) {
      copies += 1;
      const target = path.join(scratch, `glocal-${copies}`);
      await cp(FIXTURE, target, { recursive: true });
      if (change) {
        const file = path.join(target, COURSES_JSON);
        const courses = JSON.parse(await readFile(file, 'utf8'));
        await change(courses, target);
        await writeFile(file, JSON.stringify(courses, null, 2));
      }
      return target;
    }
    const logged = [];
    const run = async (overrides = {}) =>
      runImport({
        glocal: overrides.glocal ?? (await source()),
        categories: CATEGORIES,
        actor: ADMIN,
        dryRun: false,
        log: (text) => logged.push(text),
        ...overrides
      });

    async function reset() {
      await pool.query(
        'SET FOREIGN_KEY_CHECKS = 0;' +
          COURSE_TABLES.map((table) => `DELETE FROM ${table};`).join('') +
          'SET FOREIGN_KEY_CHECKS = 1;'
      );
      await pool.query("UPDATE communities SET status = 'active' WHERE id = 1");
      await chmod(stagingRoot, 0o755).catch(() => {});
      await rm(uploadRoot, { recursive: true, force: true });
      await mkdir(uploadRoot);
    }
    async function count(table) {
      const [[row]] = await pool.query(`SELECT COUNT(*) AS total FROM ${table}`);
      return Number(row.total);
    }
    async function snapshot() {
      const counts = {};
      for (const table of COURSE_TABLES) counts[table] = await count(table);
      return { counts, files: await listFiles(uploadRoot) };
    }
    const rows = async (sql, values = []) => (await pool.query(sql, values))[0];
    async function courseByPublicId(publicId) {
      const [course] = await rows('SELECT * FROM courses WHERE public_id = ?', [publicId]);
      return course;
    }
    async function detailOf(publicId) {
      const [detail] = await rows(
        'SELECT d.* FROM course_details d JOIN courses c ON c.id = d.course_id WHERE c.public_id = ?',
        [publicId]
      );
      return detail;
    }
    const skippedFor = (report, publicId) =>
      report.skipped.filter((entry) => entry.publicId === publicId);

    await t.test('dry run reports counts and writes nothing', async () => {
      await reset();
      const glocal = await source();
      const before = await snapshot();
      const report = await run({ glocal, dryRun: true });
      const after = await snapshot();
      assert.deepEqual(after.counts, before.counts);
      // The probe may leave the empty staging/ and courses/ folders; no file is written.
      assert.deepEqual(after.files, []);
      assert.equal(report.dryRun, true);
      assert.deepEqual(report.categories.planned, [
        'community-sustainability',
        'social-enterprise',
        'languages'
      ]);
      assert.deepEqual(report.courses.planned, ['course-002', 'course-001', 'chulaxl-CXLHUB00003']);
      assert.deepEqual(report.courses.existing, []);
      assert.deepEqual(report.courses.refused, []);
      assert.deepEqual(report.rows.planned, {
        course_categories: 3,
        courses: 3,
        course_details: 3,
        course_languages: 5,
        course_sections: 3,
        course_lessons: 6,
        course_mini_contents: 1,
        course_images: 3
      });
      assert.equal(report.files.planned, 3);
      assert.equal(report.files.written, 0);
      assert.equal(exitCodeFor(report), 0);
      // M8: the SHA-256 of every source file read.
      const files = report.sources.map((entry) => entry.file);
      assert.ok(files.includes(COURSES_JSON));
      assert.ok(files.includes('public/images/courses/thai-on-campus.png'));
      for (const entry of report.sources) assert.match(entry.sha256, /^[0-9a-f]{64}$/);
      const text = formatReport(report);
      assert.match(text, /DRY RUN/);
      assert.match(text, /courses: 3/);
    });

    await t.test('imports categories, courses, curriculum, mini content and images', async () => {
      await reset();
      const report = await run();
      assert.deepEqual(report.courses.failed, []);
      assert.deepEqual(report.courses.inserted, [
        'course-002',
        'course-001',
        'chulaxl-CXLHUB00003'
      ]);
      assert.deepEqual(report.rows.inserted, report.rows.planned);
      assert.equal(report.files.written, 3);
      assert.equal(exitCodeFor(report), 0);

      const categories = await rows(
        'SELECT slug, name_th, name_en, description_th, icon, sort_order, is_published ' +
          'FROM course_categories ORDER BY sort_order'
      );
      assert.deepEqual(
        categories.map((row) => [
          row.slug,
          row.name_en,
          row.icon,
          row.sort_order,
          row.is_published
        ]),
        [
          ['community-sustainability', 'Community & Sustainability', 'eco', 1, 1],
          ['social-enterprise', 'Social Enterprise', 'handshake', 2, 1],
          ['languages', 'Languages', 'translate', 3, 1]
        ]
      );
      assert.equal(categories[0].description_th, null);

      const mini = await courseByPublicId('course-002');
      assert.equal(mini.delivery_type, 'mini');
      assert.equal(mini.summary_en, 'A short learning unit');
      assert.equal(mini.duration_label, '57 min');
      assert.equal(mini.is_published, 1);
      assert.equal(mini.is_featured, 1);
      assert.equal(mini.sort_order, 0);
      assert.equal(mini.rating, null);
      assert.equal(mini.price_amount, '0.00');
      const [item] = await rows('SELECT * FROM course_mini_contents WHERE course_id = ?', [
        mini.id
      ]);
      assert.equal(item.content_type, 'video');
      assert.equal(item.video_provider, 'youtube');
      assert.equal(item.video_key, 'Y0N3P0KxNyQ');
      assert.equal(item.duration_label, '57 min');
      assert.equal(item.is_published, 1);

      const full = await courseByPublicId('course-001');
      assert.equal(full.delivery_type, 'local');
      assert.equal(full.community_id, 1);
      assert.equal(full.duration_hours, 24);
      assert.equal(full.session_count, 3);
      assert.equal(full.rating, null, 'the placeholder rating is not imported');
      assert.equal(full.sort_order, 1);
      const sections = await rows(
        'SELECT section_key, title_en, duration_label, sort_order, is_published FROM course_sections ' +
          'WHERE course_id = ? ORDER BY sort_order',
        [full.id]
      );
      assert.deepEqual(
        sections.map((row) => [
          row.section_key,
          row.title_en,
          row.duration_label,
          row.is_published
        ]),
        [
          ['1', 'Day 1', '13 February', 1],
          ['2', 'Day 2', '14 February', 1]
        ]
      );
      const lessons = await rows(
        'SELECT lesson_key, lesson_type, duration_label, is_preview, is_published FROM course_lessons ' +
          'WHERE course_id = ? ORDER BY lesson_key',
        [full.id]
      );
      assert.deepEqual(
        lessons.map((row) => [
          row.lesson_key,
          row.lesson_type,
          row.duration_label,
          row.is_preview,
          row.is_published
        ]),
        [
          ['1', 'video', '60 min', 1, 1],
          ['2', 'reading', '20 min', 0, 1],
          ['3', 'video', '90 min', 0, 1],
          ['4', 'quiz', '20 min', 0, 1]
        ]
      );
      const fullDetail = await detailOf('course-001');
      assert.equal(fullDetail.instructor_name_en, 'Founding Team');
      assert.equal(fullDetail.instructor_title_th, 'ผู้ก่อตั้ง');
      assert.equal(fullDetail.instructor_bio_en, 'A short bio');
      assert.equal(fullDetail.instructor_affiliation, 'DOT DOT Cafe & Community');
      assert.equal(fullDetail.instructor_links, null);
      assert.equal(fullDetail.prerequisites_en, 'No prior experience required.');
      assert.deepEqual(fullDetail.learning_objectives, [
        { th: 'เข้าใจเรื่องราว', en: 'Understand the story' },
        { th: 'ทดลองทำ', en: 'Try it by hand' }
      ]);
      assert.notEqual(fullDetail.thumbnail_image_id, null);
      assert.equal(fullDetail.banner_image_id, null);

      const external = await courseByPublicId('chulaxl-CXLHUB00003');
      assert.equal(external.delivery_type, 'external');
      assert.equal(external.duration_minutes, 51);
      const externalDetail = await detailOf('chulaxl-CXLHUB00003');
      assert.equal(externalDetail.source_url, 'https://chulaxlhub.com/courses/CXLHUB00003');
      assert.equal(externalDetail.intro_video_url, 'https://chulaxlhub.com/courses/CXLHUB00003');
      assert.equal(externalDetail.intro_video_duration, '4:45');
      assert.equal(externalDetail.intro_video_is_external, 1);
      assert.notEqual(externalDetail.banner_image_id, null);

      const languages = await rows(
        'SELECT language_code FROM course_languages WHERE course_id = ? ORDER BY sort_order',
        [external.id]
      );
      assert.deepEqual(
        languages.map((row) => row.language_code),
        ['en']
      );

      const images = await rows(
        'SELECT course_id, role, relative_path, mime_type, uploaded_by FROM course_images ORDER BY id'
      );
      assert.deepEqual(
        images.map((image) => [image.course_id, image.role, image.mime_type]),
        [
          [full.id, 'thumbnail', 'image/jpeg'],
          [external.id, 'thumbnail', 'image/png'],
          [external.id, 'banner', 'image/png']
        ]
      );
      for (const image of images) {
        assert.match(image.relative_path, STORED_PATH);
        assert.equal(image.uploaded_by, ADMIN);
      }
      // Every row has a file, every file has a row, and no staged copy is left.
      const files = (await listFiles(uploadRoot)).map((entry) => entry.split(':')[0]);
      assert.deepEqual(files.sort(), images.map((image) => image.relative_path).sort());
      assert.deepEqual(await listFiles(stagingRoot), []);
    });

    await t.test('second run inserts nothing', async () => {
      const before = await snapshot();
      const mark = statements.length;
      const report = await run();
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(report.categories.inserted, []);
      assert.deepEqual(report.categories.existing, [
        'community-sustainability',
        'social-enterprise',
        'languages'
      ]);
      assert.deepEqual(report.courses.inserted, []);
      assert.deepEqual(report.courses.existing, [
        'course-002',
        'course-001',
        'chulaxl-CXLHUB00003'
      ]);
      assert.equal(report.files.written, 0);
      assert.equal(exitCodeFor(report), 0);
      assert.deepEqual(
        statements.slice(mark).filter((sql) => !/^\s*SELECT\b/i.test(sql)),
        [],
        'a run with nothing to add sends only reads'
      );
    });

    await t.test('a failed course leaves nothing and the next run completes it', async () => {
      await reset();
      // The first section insert belongs to course-001, the second course in source order; its
      // thumbnail is already committed by then.
      control.fail = { pattern: /^\s*INSERT INTO course_sections\b/, skip: 0 };
      const first = await run();
      assert.equal(control.fail, null, 'the failure was injected');
      assert.deepEqual(first.courses.inserted, ['course-002', 'chulaxl-CXLHUB00003']);
      assert.equal(first.courses.failed.length, 1);
      const [failed] = first.courses.failed;
      assert.equal(failed.publicId, 'course-001');
      assert.equal(failed.outcome.status, 'rolled back');
      assert.equal(failed.outcome.removedFiles.length, 1);
      assert.deepEqual(failed.outcome.keptFiles, []);
      assert.equal(exitCodeFor(first), 1);
      assert.equal(await courseByPublicId('course-001'), undefined);
      assert.equal(await count('course_images'), 2);
      assert.equal((await listFiles(path.join(uploadRoot, 'courses'))).length, 2);
      assert.deepEqual(await listFiles(stagingRoot), []);
      assert.match(formatReport(first), /FAILED course-001/);

      const filesBefore = await listFiles(path.join(uploadRoot, 'courses'));
      const second = await run();
      assert.deepEqual(second.courses.inserted, ['course-001']);
      assert.deepEqual(second.courses.existing, ['course-002', 'chulaxl-CXLHUB00003']);
      assert.equal(exitCodeFor(second), 0);
      assert.equal(await count('courses'), 3);
      assert.equal(await count('course_sections'), 3);
      assert.equal(await count('course_images'), 3);
      const filesAfter = await listFiles(path.join(uploadRoot, 'courses'));
      assert.equal(filesAfter.length, 3);
      for (const file of filesBefore) assert.ok(filesAfter.includes(file), file);
      assert.deepEqual(await listFiles(stagingRoot), []);
    });

    await t.test('staged copies a failed course did not commit are removed', async () => {
      await reset();
      // The second image row is the external course's thumbnail: that file is committed, and its
      // banner is still a staged copy when the transaction fails.
      control.fail = { pattern: /^\s*INSERT INTO course_images\b/, skip: 1 };
      const report = await run();
      assert.equal(control.fail, null, 'the failure was injected');
      assert.deepEqual(report.courses.inserted, ['course-002', 'course-001']);
      const [failed] = report.courses.failed;
      assert.equal(failed.publicId, 'chulaxl-CXLHUB00003');
      assert.equal(failed.retryable, false);
      assert.equal(failed.outcome.status, 'rolled back');
      assert.equal(failed.outcome.removedFiles.length, 1);
      assert.deepEqual(await listFiles(stagingRoot), []);
      const files = await listFiles(path.join(uploadRoot, 'courses'));
      assert.equal(files.length, 1);
      assert.match(files[0], /^\d+\/thumbnail\/thumbnail_[0-9a-f-]{36}\.jpg:/);
      assert.equal(await courseByPublicId('chulaxl-CXLHUB00003'), undefined);
    });

    await t.test('a duplicate key from a concurrent run is reported as retryable', async () => {
      await reset();
      control.fail = {
        pattern: /^\s*INSERT INTO courses\b/,
        skip: 1,
        error: Object.assign(
          new Error("Duplicate entry 'course-001' for key 'uq_courses_public_id'"),
          {
            code: 'ER_DUP_ENTRY',
            errno: 1062
          }
        )
      };
      const report = await run();
      assert.equal(control.fail, null, 'the failure was injected');
      const [failed] = report.courses.failed;
      assert.equal(failed.publicId, 'course-001');
      assert.equal(failed.retryable, true);
      assert.equal(failed.outcome.status, 'rolled back');
      assert.equal(exitCodeFor(report), 1);
      assert.match(formatReport(report), /FAILED course-001: .*run again/);
      assert.deepEqual(await listFiles(stagingRoot), []);
      const again = await run();
      assert.deepEqual(again.courses.inserted, ['course-001']);
      assert.equal(exitCodeFor(again), 0);
    });

    await t.test('a commit with an unknown outcome stops the run for reconciliation', async () => {
      await reset();
      // The acknowledgement of course-001's commit is lost after the commit was sent.
      const service = fromMain('src/services/CourseService');
      const original = service.importCourse;
      service.importCourse = async (input, context) => {
        if (input.course.publicId !== 'course-001') return original(input, context);
        const error = new Error('commit acknowledgement lost');
        error.importOutcome = {
          status: 'needs reconciliation',
          publicId: 'course-001',
          courseId: 99,
          keptFiles: ['courses/99/thumbnail/thumbnail_x.jpg'],
          removedFiles: []
        };
        throw error;
      };
      try {
        const report = await run();
        assert.deepEqual(report.courses.inserted, ['course-002']);
        assert.deepEqual(report.courses.notAttempted, ['chulaxl-CXLHUB00003']);
        assert.equal(report.reconciliation.length, 1);
        assert.equal(exitCodeFor(report), 1);
        const text = formatReport(report);
        assert.match(text, /^!!! NEEDS RECONCILIATION/);
        assert.match(text, /course-001 \(course id 99\)/);
        assert.deepEqual(await listFiles(stagingRoot), []);
      } finally {
        service.importCourse = original;
      }
    });

    await t.test('existing rows and files are untouched', async () => {
      await reset();
      await pool.query(
        'INSERT INTO course_categories (id, slug, name_th, name_en, icon, sort_order, is_published) ' +
          "VALUES (50, 'languages', 'ภาษาเดิม', 'Old languages', 'book', 9, 1)"
      );
      await pool.query(
        'INSERT INTO courses (id, public_id, category_id, delivery_type, title_en, is_published) ' +
          "VALUES (70, 'unrelated-course', 50, 'local', 'Unrelated', 0)"
      );
      const keptFile = path.join(uploadRoot, 'courses/70/thumbnail/thumbnail_kept.png');
      await mkdir(path.dirname(keptFile), { recursive: true });
      await writeFile(keptFile, 'existing bytes');
      const [categoryBefore] = await rows(
        "SELECT * FROM course_categories WHERE slug = 'languages'"
      );
      const [courseBefore] = await rows('SELECT * FROM courses WHERE id = 70');
      const fileBefore = await stat(keptFile);

      const report = await run();
      assert.deepEqual(report.courses.failed, []);
      assert.deepEqual(report.categories.existing, ['languages']);
      assert.deepEqual(report.categories.inserted, [
        'community-sustainability',
        'social-enterprise'
      ]);

      assert.deepEqual(
        (await rows("SELECT * FROM course_categories WHERE slug = 'languages'"))[0],
        categoryBefore
      );
      assert.deepEqual((await rows('SELECT * FROM courses WHERE id = 70'))[0], courseBefore);
      assert.equal(await readFile(keptFile, 'utf8'), 'existing bytes');
      const fileAfter = await stat(keptFile);
      assert.equal(fileAfter.ino, fileBefore.ino);
      assert.equal(fileAfter.mtimeMs, fileBefore.mtimeMs);
      // The course is placed in the existing category.
      assert.equal((await courseByPublicId('chulaxl-CXLHUB00003')).category_id, 50);
    });

    await t.test('placeholder lesson links and thumbnails are dropped and reported', async () => {
      await reset();
      const report = await run();
      const dropped = skippedFor(report, 'course-001').map((entry) => entry.field);
      for (const field of [
        'curriculum[0].lessons[0].videoUrl',
        'curriculum[0].lessons[0].thumbnail',
        'curriculum[1].lessons[0].videoUrl',
        'curriculum[1].lessons[0].thumbnail',
        'rating',
        'studentsEnrolled',
        'maxStudents',
        'topics',
        'instructor.coursesCount',
        'instructor.studentsCount',
        'instructor.rating'
      ]) {
        assert.ok(dropped.includes(field), field);
      }
      // A null placeholder has nothing to drop.
      assert.ok(!skippedFor(report, 'course-002').some((entry) => entry.field === 'rating'));
      const [column] = await rows(
        'SELECT COUNT(*) AS total FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() ' +
          "AND TABLE_NAME = 'course_lessons' AND COLUMN_NAME LIKE '%url%'"
      );
      assert.equal(Number(column.total), 0);
      assert.match(formatReport(report), /course-001 curriculum\[0\]\.lessons\[0\]\.videoUrl/);
    });

    await t.test('bad URLs are skipped and reported', async () => {
      await reset();
      const glocal = await source((courses) => {
        const external = courses[2];
        external.sourceUrl = 'java\tscript:alert(1)';
        external.introVideo.url = 'https://user:pw@chulaxlhub.com/intro';
        courses[1].instructor.socialLinks = {
          website: 'http://insecure.example.org',
          facebook: 'https://www.facebook.com/dotdot',
          instagram: 'data:text/html,hi',
          email: 'https://example.org/mail',
          tiktok: 'dotdot'
        };
      });
      const report = await run({ glocal });
      assert.deepEqual(report.courses.failed, []);
      assert.deepEqual(report.courses.inserted.length, 3);
      // A refused sourceUrl leaves a local course, not an external one with no URL.
      assert.equal((await courseByPublicId('chulaxl-CXLHUB00003')).delivery_type, 'local');
      const externalDetail = await detailOf('chulaxl-CXLHUB00003');
      assert.equal(externalDetail.source_url, null);
      assert.equal(externalDetail.intro_video_url, null);
      assert.equal(externalDetail.intro_video_duration, null);
      assert.deepEqual(
        skippedFor(report, 'chulaxl-CXLHUB00003')
          .filter((entry) => ['sourceUrl', 'introVideo.url'].includes(entry.field))
          .map((entry) => entry.field)
          .sort(),
        ['introVideo.url', 'sourceUrl']
      );
      assert.deepEqual((await detailOf('course-001')).instructor_links, [
        { kind: 'facebook', url: 'https://www.facebook.com/dotdot' }
      ]);
      assert.deepEqual(
        skippedFor(report, 'course-001')
          .filter((entry) => entry.field.startsWith('instructor.socialLinks.'))
          .map((entry) => entry.field)
          .sort(),
        [
          'instructor.socialLinks.email',
          'instructor.socialLinks.instagram',
          'instructor.socialLinks.tiktok',
          'instructor.socialLinks.website'
        ]
      );
    });

    await t.test('an image used twice gets two rows and two files', async () => {
      await reset();
      const glocal = await source((courses) => {
        courses[2].banner = courses[2].thumbnail;
      });
      const report = await run({ glocal });
      assert.deepEqual(report.courses.failed, []);
      const external = await courseByPublicId('chulaxl-CXLHUB00003');
      const images = await rows(
        'SELECT role, relative_path FROM course_images WHERE course_id = ? ORDER BY id',
        [external.id]
      );
      assert.deepEqual(
        images.map((image) => image.role),
        ['thumbnail', 'banner']
      );
      assert.notEqual(images[0].relative_path, images[1].relative_path);
      const files = await listFiles(path.join(uploadRoot, 'courses', String(external.id)));
      assert.equal(files.length, 2);
      const inodes = files.map((entry) => entry.split(':')[2]);
      assert.notEqual(inodes[0], inodes[1]);
    });

    await t.test('a missing image is reported, not fatal', async () => {
      await reset();
      const glocal = await source((courses) => {
        courses[1].thumbnail = 'images/courses/not-there.jpg';
        courses[2].banner = '../outside.png';
      });
      const report = await run({ glocal });
      assert.deepEqual(report.courses.failed, []);
      assert.equal(report.courses.inserted.length, 3);
      assert.equal((await detailOf('course-001')).thumbnail_image_id, null);
      assert.equal((await detailOf('chulaxl-CXLHUB00003')).banner_image_id, null);
      assert.equal(await count('course_images'), 1);
      const reasons = report.skipped
        .filter((entry) => ['thumbnail', 'banner'].includes(entry.field))
        .map((entry) => [entry.publicId, entry.field, entry.reason]);
      assert.deepEqual(reasons, [
        ['course-001', 'thumbnail', 'missing file'],
        ['chulaxl-CXLHUB00003', 'banner', 'missing file']
      ]);
      assert.deepEqual(await listFiles(stagingRoot), []);
    });

    await t.test(
      'an image that does not decode is reported and the course is still imported',
      async () => {
        await reset();
        const glocal = await source(async (courses, root) => {
          await writeFile(path.join(root, 'public', courses[1].thumbnail), 'this is not an image');
        });
        const dry = await run({ glocal, dryRun: true });
        assert.equal(dry.files.planned, 2);
        assert.deepEqual(
          skippedFor(dry, 'course-001')
            .filter((entry) => entry.field === 'thumbnail')
            .map((entry) => entry.reason),
          ['not a valid image']
        );
        const report = await run({ glocal });
        assert.deepEqual(report.courses.failed, []);
        assert.ok(report.courses.inserted.includes('course-001'));
        assert.equal((await detailOf('course-001')).thumbnail_image_id, null);
        assert.equal(await count('course_images'), 2);
        assert.deepEqual(await listFiles(stagingRoot), []);
      }
    );

    await t.test('the dry run reports an inactive community', async () => {
      await reset();
      await pool.query("UPDATE communities SET status = 'archived' WHERE id = 1");
      const before = await snapshot();
      const report = await run({ dryRun: true });
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(report.courses.refused, [
        { publicId: 'course-001', reason: 'community dot-dot-cafe-community is not active' }
      ]);
      assert.deepEqual(report.courses.planned, ['course-002', 'chulaxl-CXLHUB00003']);
      assert.equal(exitCodeFor(report), 1);
      assert.match(formatReport(report), /REFUSED course-001: community dot-dot-cafe-community/);

      // A course without a category mapping is refused the same way.
      const unmapped = await run({
        dryRun: true,
        glocal: await source((courses) => {
          courses[0].id = 'course-unmapped';
        })
      });
      assert.ok(
        unmapped.courses.refused.some(
          (entry) => entry.publicId === 'course-unmapped' && /category/.test(entry.reason)
        )
      );
    });

    await t.test('refuses when the course tables are missing', async () => {
      await reset();
      await pool.query('RENAME TABLE course_mini_contents TO course_mini_contents_hidden');
      try {
        await assert.rejects(
          run(),
          /course tables are missing; apply sql\/upgrades\/2026-12-17-courses\.sql/
        );
        await assert.rejects(run({ dryRun: true }), /course tables are missing/);
        assert.equal(await count('courses'), 0);
        assert.equal(await count('course_categories'), 0);
        assert.deepEqual(await listFiles(uploadRoot), []);
      } finally {
        await pool.query('RENAME TABLE course_mini_contents_hidden TO course_mini_contents');
      }
    });

    await t.test('stops before writing when the upload root probe fails', async () => {
      await reset();
      await mkdir(stagingRoot);
      await chmod(stagingRoot, 0o555);
      try {
        const before = await snapshot();
        await assert.rejects(run(), /upload root check failed \(EACCES\)/);
        await assert.rejects(run({ dryRun: true }), /upload root check failed/);
        assert.deepEqual(await snapshot(), before);
        assert.deepEqual(await listFiles(uploadRoot), []);
      } finally {
        await chmod(stagingRoot, 0o755);
      }
    });

    await t.test('refuses a non-admin actor', async () => {
      await reset();
      const before = await snapshot();
      await assert.rejects(run({ actor: MEMBER }), /active admin/);
      await assert.rejects(run({ actor: RETIRED_ADMIN }), /active admin/);
      await assert.rejects(run({ actor: 4242, dryRun: true }), /active admin/);
      assert.deepEqual(await snapshot(), before);
    });

    await t.test('the import sends no UPDATE, DELETE or schema change', async () => {
      assert.ok(statements.some((sql) => /^\s*INSERT INTO courses\b/.test(sql)));
      // Every statement the suite's runs sent, including the failed and refused ones.
      assert.deepEqual(
        statements.filter((sql) => FORBIDDEN_STATEMENT.test(sql)),
        []
      );
      // The script holds no SQL of its own: it calls the service and read-only model lookups.
      const script = await readFile(
        path.join(__dirname, '../../netzero-server/scripts/importGlocalCourses.js'),
        'utf8'
      );
      assert.doesNotMatch(script, /\b(UPDATE|DELETE|REPLACE|TRUNCATE|DROP|ALTER|INSERT)\b/);
      assert.doesNotMatch(script, /\.(execute|query)\(|\bpool\b/);
    });
  }
);

test('importGlocalCourses reads its command line', () => {
  const { parseArguments } = fromMain('scripts/importGlocalCourses');
  assert.deepEqual(
    parseArguments([
      '--glocal',
      '/tmp/glocal',
      '--categories',
      '/tmp/categories.json',
      '--actor',
      '7',
      '--dry-run'
    ]),
    { glocal: '/tmp/glocal', categories: '/tmp/categories.json', actor: 7, dryRun: true }
  );
  for (const bad of [
    [],
    ['--glocal', '/x', '--categories', '/c'],
    ['--glocal', '/x', '--actor', '1'],
    ['--glocal', '/x', '--categories', '/c', '--actor', 'abc'],
    ['--glocal', '/x', '--categories', '/c', '--actor', '1', '--replace'],
    ['--glocal', '/x', '--categories', '/c', '--actor', '1', '--nope']
  ]) {
    assert.throws(
      () => parseArguments(bad),
      (error) => error.exitCode === 2 && /Usage/.test(error.message),
      JSON.stringify(bad)
    );
  }
});

test('an unknown argument exits 2 with the usage', () => {
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, '../../netzero-server/scripts/importGlocalCourses.js'), '--nope'],
    { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' }, timeout: 30000 }
  );
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /Usage: node scripts\/importGlocalCourses\.js/);
});
