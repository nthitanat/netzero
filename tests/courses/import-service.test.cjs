const assert = require('node:assert/strict');
const { mkdir, mkdtemp, readdir, readFile, stat, writeFile } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const {
  startDatabase,
  applyCanonicalSchema,
  bindFixturePool
} = require('../support/isolatedMysql.cjs');

const fromMain = (relative) => require('../../netzero-server/' + relative);
const mysqld = process.env.NETZERO_TEST_MYSQLD;

const ADMIN = 7;
const COURSE_TABLES = [
  'course_categories',
  'courses',
  'course_images',
  'course_details',
  'course_languages',
  'course_sections',
  'course_lessons',
  'course_mini_contents'
];
// A statement the insert-only import must never send (M2), data or schema.
const FORBIDDEN_STATEMENT =
  /^\s*(UPDATE|DELETE|REPLACE|TRUNCATE|DROP|ALTER|RENAME\s+TABLE|INSERT\b[^;]*ON DUPLICATE)/i;
// The same words anywhere in the source text of the service and the five course models.
const FORBIDDEN_SOURCE =
  /\b(UPDATE|DELETE|REPLACE|TRUNCATE|DROP|ALTER)\b|ON\s+DUPLICATE|RENAME\s+TABLE/i;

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
  'isolated MySQL runs the insert-only course import writes',
  {
    skip: !mysqld && 'Set NETZERO_TEST_MYSQLD to a local MySQL server binary',
    timeout: 180000
  },
  async (t) => {
    process.env.NODE_ENV = 'test';
    const scratch = await mkdtemp('/tmp/netzero-course-import-service-');
    // The upload root is read when the configuration loads, so it is set before anything loads it.
    process.env.UPLOAD_DIR = path.join(scratch, 'uploads');
    await mkdir(process.env.UPLOAD_DIR);
    const uploadRoot = process.env.UPLOAD_DIR;
    const coursesRoot = path.join(uploadRoot, 'courses');
    const pool = await startDatabase(t, scratch);
    t.after(() => pool.end());
    await applyCanonicalSchema(pool);
    bindFixturePool(pool);

    // Every statement either runner sends is recorded. `failWhen` makes a matching statement throw
    // inside the transaction; `loseAcknowledgement` lets the transaction commit and then reports
    // the commit outcome as unknown, as withTransaction does when the acknowledgement is lost.
    const database = fromMain('src/config/database');
    const statements = [];
    const control = { failWhen: null, loseAcknowledgement: false };
    function spy(tx) {
      const record =
        (method) =>
        async (sql, ...rest) => {
          const text = typeof sql === 'string' ? sql : sql.sql;
          statements.push(text);
          if (control.failWhen && control.failWhen.test(text)) throw new Error('forced failure');
          return tx[method](sql, ...rest);
        };
      return { ...tx, execute: record('execute'), query: record('query') };
    }
    const runTransaction = database.withTransaction;
    const runRead = database.withDatabaseRead;
    database.withTransaction = async (operation, context) => {
      const result = await runTransaction((tx) => operation(spy(tx)), context);
      if (control.loseAcknowledgement) {
        control.loseAcknowledgement = false;
        throw Object.assign(new Error('commit acknowledgement lost'), {
          commitOutcomeUnknown: true
        });
      }
      return result;
    };
    database.withDatabaseRead = (operation, context) =>
      runRead((tx) => operation(spy(tx)), context);

    await pool.query(
      'INSERT INTO users (id, email, password, firstName, lastName, role, isActive) VALUES ' +
        `(${ADMIN}, 'admin@example.test', 'x', 'Ad', 'Min', 'admin', 1)`
    );
    await pool.query(
      'INSERT INTO communities (id, slug, name_th, name_en, type, status) VALUES ' +
        "(1, 'alpha', 'อัลฟา', 'Alpha', 'community', 'active')," +
        "(2, 'gamma', 'แกมมา', 'Gamma', 'community', 'archived')"
    );
    // A category that exists before the import; its row must stay exactly as it is.
    await pool.query(
      'INSERT INTO course_categories (slug, name_th, name_en, sort_order, is_published) VALUES ' +
        "('languages', 'ภาษาเดิม', 'Old languages', 9, 1)"
    );

    const CourseService = fromMain('src/services/CourseService');
    const { getStagingRoot } = fromMain('src/config/uploadRoot');
    const sharp = fromMain('node_modules/sharp');

    // commitImage hard-links the staged file, so every staged copy sits on the upload root.
    let staged = 0;
    async function stage(color = '#c00') {
      staged += 1;
      const bytes = await sharp({
        create: { width: 8, height: 6, channels: 3, background: color }
      })
        .png()
        .toBuffer();
      await mkdir(getStagingRoot(), { recursive: true });
      const target = path.join(getStagingRoot(), `fixture-${staged}.png`);
      await writeFile(target, bytes);
      return { path: target, originalname: `fixture-${staged}.png` };
    }

    async function counts() {
      const result = {};
      for (const table of COURSE_TABLES) {
        const [[row]] = await pool.query(`SELECT COUNT(*) AS total FROM ${table}`);
        result[table] = Number(row.total);
      }
      return result;
    }

    async function courseRow(publicId) {
      const [[row]] = await pool.query('SELECT * FROM courses WHERE public_id = ?', [publicId]);
      return row;
    }

    function fullCourse(extra = {}) {
      return {
        publicId: 'course-002',
        categorySlug: 'social-enterprise',
        communitySlug: null,
        deliveryType: 'local',
        titleTh: 'คอร์สเต็ม',
        titleEn: 'Full course',
        summaryTh: '',
        summaryEn: 'A full course',
        level: 'beginner',
        isFeatured: true,
        isPublished: true,
        sortOrder: 1,
        priceAmount: 0,
        currency: 'THB',
        durationHours: 3,
        durationLabel: '3 hours',
        fullDescriptionTh: '',
        fullDescriptionEn: 'Long text',
        learningObjectives: [{ th: 'เข้าใจ', en: 'Understand' }],
        instructorNameEn: 'Teacher',
        instructorAffiliation: '',
        instructorLinks: [{ kind: 'website', url: 'https://example.org/teacher' }],
        hasCertificate: true,
        sourceUrl: null,
        languages: ['th', 'en'],
        sections: [
          {
            sectionKey: '1',
            titleEn: 'Start',
            titleTh: '',
            durationLabel: '1 hour',
            sortOrder: 0,
            isPublished: true,
            lessons: [
              {
                lessonKey: '1',
                titleEn: 'Welcome',
                lessonType: 'video',
                durationLabel: '4:45',
                isPreview: true,
                sortOrder: 0,
                isPublished: true
              },
              {
                lessonKey: '2',
                titleEn: 'Reading',
                lessonType: 'reading',
                sortOrder: 1,
                isPublished: true
              }
            ]
          },
          {
            sectionKey: '2',
            titleEn: 'Next',
            sortOrder: 1,
            isPublished: true,
            lessons: [
              {
                lessonKey: '3',
                titleEn: 'Quiz',
                lessonType: 'quiz',
                durationLabel: '10 questions',
                sortOrder: 0,
                isPublished: true
              }
            ]
          }
        ],
        ...extra
      };
    }

    function miniCourse(extra = {}) {
      return {
        publicId: 'course-001',
        categorySlug: 'community-sustainability',
        communitySlug: 'alpha',
        deliveryType: 'mini',
        titleTh: 'มินิ',
        titleEn: 'Mini',
        isPublished: true,
        sortOrder: 0,
        priceAmount: 0,
        durationLabel: '4:45',
        languages: ['th'],
        contents: [
          {
            position: 1,
            contentType: 'video',
            videoProvider: 'youtube',
            videoKey: 'dQw4w9WgXcQ',
            durationLabel: '4:45',
            isPublished: true
          }
        ],
        ...extra
      };
    }

    // `run` starts the call only once the counts and files are recorded.
    let lastOutcome;
    async function refusal(run, code, message) {
      const before = await counts();
      const filesBefore = await listFiles(coursesRoot);
      const mark = statements.length;
      await assert.rejects(run(), (error) => {
        lastOutcome = error.importOutcome;
        assert.equal(error.code, code);
        if (message) assert.match(error.message, message);
        return true;
      });
      assert.deepEqual(await counts(), before);
      assert.deepEqual(await listFiles(coursesRoot), filesBefore);
      return statements.slice(mark);
    }

    await t.test('importCategories inserts new slugs and keeps existing ones', async () => {
      const [[existingBefore]] = await pool.query(
        "SELECT * FROM course_categories WHERE slug = 'languages'"
      );
      const result = await CourseService.importCategories({
        categories: [
          {
            slug: 'community-sustainability',
            nameTh: 'ความยั่งยืน',
            nameEn: 'Community sustainability',
            descriptionTh: '',
            descriptionEn: null,
            icon: 'eco',
            sortOrder: 1,
            isPublished: true
          },
          {
            slug: 'social-enterprise',
            nameTh: 'กิจการเพื่อสังคม',
            nameEn: 'Social enterprise',
            icon: 'handshake',
            sortOrder: 2,
            isPublished: true
          },
          {
            slug: 'languages',
            nameTh: 'ภาษา',
            nameEn: 'Languages',
            icon: 'translate',
            sortOrder: 3,
            isPublished: true
          }
        ]
      });
      assert.deepEqual(result, {
        inserted: ['community-sustainability', 'social-enterprise'],
        existing: ['languages']
      });
      const [[existingAfter]] = await pool.query(
        "SELECT * FROM course_categories WHERE slug = 'languages'"
      );
      assert.deepEqual(existingAfter, existingBefore);
      const [[inserted]] = await pool.query(
        "SELECT * FROM course_categories WHERE slug = 'community-sustainability'"
      );
      assert.equal(inserted.description_th, null, 'an empty text is stored as NULL');
      assert.equal(inserted.is_published, 1);

      const again = await CourseService.importCategories({
        categories: [
          {
            slug: 'social-enterprise',
            nameTh: 'x',
            nameEn: 'y',
            isPublished: true
          }
        ]
      });
      assert.deepEqual(again, {
        inserted: [],
        existing: ['social-enterprise']
      });
    });

    await t.test('a published category needs a Thai and an English name', async () => {
      for (const names of [
        { nameTh: 'ไทย', nameEn: '' },
        { nameTh: null, nameEn: 'English' }
      ]) {
        await refusal(
          () =>
            CourseService.importCategories({
              categories: [{ slug: 'nameless', ...names, isPublished: true }]
            }),
          'VALIDATION'
        );
      }
    });

    await t.test('imports a full course with curriculum and images', async () => {
      const thumbnail = await stage('#c00');
      const banner = await stage('#0a0');
      const result = await CourseService.importCourse({
        actorId: ADMIN,
        course: fullCourse(),
        images: [
          {
            role: 'thumbnail',
            stagedFile: thumbnail,
            altTh: '',
            altEn: 'Thumb'
          },
          {
            role: 'banner',
            stagedFile: banner,
            altTh: 'แบนเนอร์',
            altEn: 'Banner'
          }
        ]
      });
      assert.equal(result.status, 'inserted');
      assert.deepEqual(result.counts, {
        sections: 2,
        lessons: 3,
        contents: 0,
        images: 2,
        languages: 2
      });
      const row = await courseRow('course-002');
      assert.equal(row.id, result.courseId);
      assert.equal(row.summary_th, null, 'an empty text is stored as NULL');
      assert.equal(row.is_published, 1);
      assert.equal(row.price_amount, '0.00');
      assert.equal(row.community_id, null);

      const [images] = await pool.query(
        'SELECT * FROM course_images WHERE course_id = ? ORDER BY id',
        [row.id]
      );
      assert.deepEqual(
        images.map((image) => image.role),
        ['thumbnail', 'banner']
      );
      for (const image of images) {
        assert.match(
          image.relative_path,
          new RegExp(`^courses/${row.id}/${image.role}/${image.role}_[0-9a-f-]{36}\\.png$`)
        );
        assert.equal(image.uploaded_by, ADMIN);
        assert.equal(image.mime_type, 'image/png');
        await stat(path.join(uploadRoot, image.relative_path));
      }
      assert.equal(images[0].alt_th, null);
      const [[details]] = await pool.query('SELECT * FROM course_details WHERE course_id = ?', [
        row.id
      ]);
      assert.equal(details.thumbnail_image_id, images[0].id);
      assert.equal(details.banner_image_id, images[1].id);
      assert.equal(details.full_description_th, null);
      assert.equal(details.instructor_affiliation, null);
      assert.deepEqual(details.instructor_links, [
        { kind: 'website', url: 'https://example.org/teacher' }
      ]);
      const [sections] = await pool.query(
        'SELECT section_key, title_th, is_published FROM course_sections WHERE course_id = ? ORDER BY sort_order',
        [row.id]
      );
      assert.deepEqual(
        sections.map((section) => [section.section_key, section.title_th, section.is_published]),
        [
          ['1', null, 1],
          ['2', null, 1]
        ]
      );
      const [lessons] = await pool.query(
        'SELECT lesson_key, lesson_type, is_preview FROM course_lessons WHERE course_id = ? ORDER BY lesson_key',
        [row.id]
      );
      assert.deepEqual(
        lessons.map((lesson) => [lesson.lesson_key, lesson.lesson_type, lesson.is_preview]),
        [
          ['1', 'video', 1],
          ['2', 'reading', 0],
          ['3', 'quiz', 0]
        ]
      );
      const [languages] = await pool.query(
        'SELECT language_code FROM course_languages WHERE course_id = ? ORDER BY sort_order',
        [row.id]
      );
      assert.deepEqual(
        languages.map((language) => language.language_code),
        ['th', 'en']
      );
      // The staged copies became the stored files.
      assert.deepEqual(await listFiles(getStagingRoot()), []);
    });

    await t.test('imports a mini course with a video item', async () => {
      const thumbnail = await stage('#00c');
      const videoThumbnail = await stage('#ccc');
      const result = await CourseService.importCourse({
        actorId: ADMIN,
        course: miniCourse(),
        images: [
          { role: 'thumbnail', stagedFile: thumbnail, altEn: 'Mini' },
          {
            role: 'video_thumbnail',
            stagedFile: videoThumbnail,
            displayPosition: 1
          }
        ]
      });
      assert.equal(result.status, 'inserted');
      assert.deepEqual(result.counts, {
        sections: 0,
        lessons: 0,
        contents: 1,
        images: 2,
        languages: 1
      });
      const row = await courseRow('course-001');
      assert.equal(row.community_id, 1);
      assert.equal(row.outline_kind, 'mini');
      const [[item]] = await pool.query('SELECT * FROM course_mini_contents WHERE course_id = ?', [
        row.id
      ]);
      assert.equal(item.content_type, 'video');
      assert.equal(item.video_key, 'dQw4w9WgXcQ');
      assert.equal(item.is_published, 1);
      const [[videoImage]] = await pool.query(
        "SELECT id FROM course_images WHERE course_id = ? AND role = 'video_thumbnail'",
        [row.id]
      );
      assert.equal(item.video_thumbnail_image_id, videoImage.id);
    });

    await t.test('an existing public id is kept and nothing is written', async () => {
      const before = await counts();
      const filesBefore = await listFiles(coursesRoot);
      const original = await courseRow('course-002');
      const staging = await stage();
      const mark = statements.length;
      const result = await CourseService.importCourse({
        actorId: ADMIN,
        course: fullCourse({ titleEn: 'Changed title' }),
        images: [{ role: 'thumbnail', stagedFile: staging }]
      });
      assert.equal(result.status, 'existing');
      assert.equal(result.courseId, original.id);
      assert.deepEqual(
        statements.slice(mark).filter((sql) => !/^\s*SELECT\b/i.test(sql)),
        [],
        'only reads ran'
      );
      assert.deepEqual(await counts(), before);
      assert.deepEqual(await listFiles(coursesRoot), filesBefore);
      assert.deepEqual(await courseRow('course-002'), original);
      // The caller's staged copy is the caller's to clear.
      await stat(staging.path);
    });

    await t.test('publish invariant', async () => {
      const thumbnail = await stage();
      // The thumbnail is committed before the check fails, so it is removed again: no rows and no
      // files are left.
      await refusal(
        () =>
          CourseService.importCourse({
            actorId: ADMIN,
            course: fullCourse({ publicId: 'course-empty', sections: [] }),
            images: [{ role: 'thumbnail', stagedFile: thumbnail }]
          }),
        'CONFLICT',
        /^A published course needs published content$/
      );
      assert.equal(await courseRow('course-empty'), undefined);
      assert.equal(lastOutcome.status, 'rolled back');
      assert.equal(lastOutcome.removedFiles.length, 1);
      assert.match(lastOutcome.removedFiles[0], /^courses\/\d+\/thumbnail\/thumbnail_/);

      // An unpublished section does not count, and neither does an unpublished mini item.
      await refusal(
        () =>
          CourseService.importCourse({
            actorId: ADMIN,
            course: fullCourse({
              publicId: 'course-hidden-sections',
              sections: [{ ...fullCourse().sections[1], isPublished: false }]
            }),
            images: []
          }),
        'CONFLICT'
      );
      await refusal(
        () =>
          CourseService.importCourse({
            actorId: ADMIN,
            course: miniCourse({
              publicId: 'course-hidden-item',
              contents: [{ ...miniCourse().contents[0], isPublished: false }]
            }),
            images: []
          }),
        'CONFLICT'
      );

      // An unpublished course needs no published content.
      const draft = await CourseService.importCourse({
        actorId: ADMIN,
        course: fullCourse({
          publicId: 'course-draft',
          isPublished: false,
          sections: []
        }),
        images: []
      });
      assert.equal(draft.status, 'inserted');
      assert.equal((await courseRow('course-draft')).is_published, 0);
    });

    await t.test('a failure after files are committed removes only those files', async () => {
      // An unrelated file that this call did not create, in a generated-looking name.
      const unrelatedDirectory = path.join(coursesRoot, '999', 'thumbnail');
      await mkdir(unrelatedDirectory, { recursive: true });
      const unrelated = path.join(
        unrelatedDirectory,
        'thumbnail_00000000-0000-4000-8000-000000000000.png'
      );
      await writeFile(unrelated, 'unrelated bytes');
      const unrelatedStats = await stat(unrelated);
      const before = await counts();
      const filesBefore = await listFiles(coursesRoot);

      const thumbnail = await stage();
      const banner = await stage('#0f0');
      control.failWhen = /INSERT INTO course_languages/;
      try {
        await assert.rejects(
          CourseService.importCourse({
            actorId: ADMIN,
            course: fullCourse({ publicId: 'course-broken' }),
            images: [
              { role: 'thumbnail', stagedFile: thumbnail },
              { role: 'banner', stagedFile: banner }
            ]
          }),
          (error) => {
            assert.equal(error.message, 'forced failure');
            assert.equal(error.importOutcome.status, 'rolled back');
            assert.equal(error.importOutcome.publicId, 'course-broken');
            assert.equal(error.importOutcome.removedFiles.length, 2);
            for (const removed of error.importOutcome.removedFiles) {
              assert.match(removed, /^courses\/\d+\/(thumbnail|banner)\//);
            }
            return true;
          }
        );
      } finally {
        control.failWhen = null;
      }
      assert.deepEqual(await counts(), before);
      assert.deepEqual(await listFiles(coursesRoot), filesBefore);
      assert.equal(await readFile(unrelated, 'utf8'), 'unrelated bytes');
      assert.equal((await stat(unrelated)).ino, unrelatedStats.ino);
      assert.equal(await courseRow('course-broken'), undefined);
    });

    await t.test('a lost commit acknowledgement keeps the files', async () => {
      const filesBefore = await listFiles(coursesRoot);
      const thumbnail = await stage();
      control.loseAcknowledgement = true;
      let outcome;
      await assert.rejects(
        CourseService.importCourse({
          actorId: ADMIN,
          course: fullCourse({ publicId: 'course-unknown' }),
          images: [{ role: 'thumbnail', stagedFile: thumbnail }]
        }),
        (error) => {
          assert.equal(error.commitOutcomeUnknown, true);
          outcome = error.importOutcome;
          return true;
        }
      );
      assert.equal(outcome.status, 'needs reconciliation');
      assert.equal(outcome.publicId, 'course-unknown');
      assert.equal(outcome.keptFiles.length, 1);
      assert.deepEqual(outcome.removedFiles, []);
      // Here the commit did happen: the row exists and its file is kept.
      const row = await courseRow('course-unknown');
      assert.equal(outcome.courseId, row.id);
      await stat(path.join(uploadRoot, outcome.keptFiles[0]));
      const filesAfter = await listFiles(coursesRoot);
      assert.equal(filesAfter.length, filesBefore.length + 1);
      for (const file of filesBefore) assert.ok(filesAfter.includes(file), file);
    });

    await t.test('archived community refuses a published course', async () => {
      const thumbnail = await stage();
      const sent = await refusal(
        () =>
          CourseService.importCourse({
            actorId: ADMIN,
            course: miniCourse({
              publicId: 'course-archived',
              communitySlug: 'gamma'
            }),
            images: [{ role: 'thumbnail', stagedFile: thumbnail }]
          }),
        'VALIDATION',
        /community/i
      );
      assert.deepEqual(
        sent.filter((sql) => !/^\s*SELECT\b/i.test(sql)),
        []
      );
      // The same course, unpublished, may belong to the archived community.
      const draft = await CourseService.importCourse({
        actorId: ADMIN,
        course: miniCourse({
          publicId: 'course-archived-draft',
          communitySlug: 'gamma',
          isPublished: false
        }),
        images: []
      });
      assert.equal(draft.status, 'inserted');
    });

    await t.test('refuses invalid records before writing anything', async () => {
      const cases = [
        ['unknown category', fullCourse({ publicId: 'c-1', categorySlug: 'nope' })],
        ['unknown community', fullCourse({ publicId: 'c-2', communitySlug: 'nope' })],
        [
          'mini course with sections',
          miniCourse({ publicId: 'c-3', sections: fullCourse().sections })
        ],
        [
          'full course with contents',
          fullCourse({ publicId: 'c-4', contents: miniCourse().contents })
        ],
        ['http source URL', fullCourse({ publicId: 'c-5', sourceUrl: 'http://example.org' })],
        [
          'javascript intro video',
          fullCourse({
            publicId: 'c-6',
            introVideoUrl: 'java\tscript:alert(1)'
          })
        ],
        [
          'credentials in a URL',
          fullCourse({
            publicId: 'c-7',
            sourceUrl: 'https://user:pw@example.org'
          })
        ],
        [
          'contact instructor link',
          fullCourse({
            publicId: 'c-8',
            instructorLinks: [{ kind: 'email', url: 'https://example.org' }]
          })
        ],
        [
          'data instructor link',
          fullCourse({
            publicId: 'c-9',
            instructorLinks: [{ kind: 'website', url: 'data:text/html,x' }]
          })
        ],
        ['missing price', fullCourse({ publicId: 'c-10', priceAmount: undefined })],
        ['null price', fullCourse({ publicId: 'c-11', priceAmount: null })],
        ['NaN price', fullCourse({ publicId: 'c-12', priceAmount: Number.NaN })],
        ['malformed public id', fullCourse({ publicId: '../x' })]
      ];
      // A staged file outside staging (here a stored file) is refused before anything runs, and
      // the file is still there.
      const [[stored]] = await pool.query(
        "SELECT relative_path FROM course_images WHERE role = 'banner' LIMIT 1"
      );
      const storedPath = path.join(uploadRoot, stored.relative_path);
      await refusal(
        () =>
          CourseService.importCourse({
            actorId: ADMIN,
            course: fullCourse({ publicId: 'c-13' }),
            images: [{ role: 'banner', stagedFile: { path: storedPath, originalname: 'x.png' } }]
          }),
        'VALIDATION',
        /staged copy/
      );
      await stat(storedPath);
      for (const [label, course] of cases) {
        const thumbnail = await stage();
        const sent = await refusal(
          () =>
            CourseService.importCourse({
              actorId: ADMIN,
              course,
              images: [{ role: 'thumbnail', stagedFile: thumbnail }]
            }),
          'VALIDATION'
        );
        assert.deepEqual(
          sent.filter((sql) => !/^\s*SELECT\b/i.test(sql)),
          [],
          label
        );
      }
    });

    await t.test('no UPDATE or DELETE', async () => {
      const thumbnail = await stage();
      await CourseService.importCategories({
        categories: [{ slug: 'extra', nameTh: 'เพิ่ม', nameEn: 'Extra', isPublished: true }]
      });
      await CourseService.importCourse({
        actorId: ADMIN,
        course: fullCourse({ publicId: 'course-scan', categorySlug: 'extra' }),
        images: [{ role: 'thumbnail', stagedFile: thumbnail }]
      });
      assert.ok(statements.some((sql) => /^\s*INSERT INTO courses\b/.test(sql)));
      // Every statement the suite sent through the service, including the failed runs above.
      assert.deepEqual(
        statements.filter((sql) => FORBIDDEN_STATEMENT.test(sql)),
        []
      );

      for (const relative of [
        'src/services/CourseService.js',
        'src/models/CourseCategory.js',
        'src/models/Course.js',
        'src/models/CourseImage.js',
        'src/models/CourseCurriculum.js',
        'src/models/CourseMiniContent.js'
      ]) {
        const source = await readFile(
          path.join(__dirname, '../../netzero-server', relative),
          'utf8'
        );
        assert.doesNotMatch(source, FORBIDDEN_SOURCE, relative);
      }
    });
  }
);
