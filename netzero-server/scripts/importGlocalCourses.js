// One-time, insert-only import of Glocal's bundled courses into NetZero (courses design: Import,
// decisions K8, K11, K12, K15 and M1-M10).
//
//   node scripts/importGlocalCourses.js --glocal <source folder> --categories <file>
//        --actor <adminId> [--dry-run]
//
// <source folder> holds Glocal's src/lib/catalog/data/courses.json and the public/images files it
// names (a `git archive` of a verified revision). <file> is the category file, normally
// scripts/data/glocal-course-categories.json.
//
// Insert only. The script writes through CourseService and the shared image store and holds no
// SQL. A category that exists (by slug) and a course that exists (by public ID) are reported and
// left exactly as they are; nothing that exists is ever changed or removed. Each course goes in
// whole, in one transaction, or not at all, so a run that stopped half-way is completed by
// running it again. The only files it removes are the staged copies this run made in the upload
// root's staging folder, and (through the service) a course's new image files when its
// transaction certainly rolled back. When the commit outcome is unknown, every file is kept and
// the course is reported as needing reconciliation.
//
// Order: readiness, actor, source (SHA-256 per file), upload root probe, plan, then the writes.
// The plan runs every check the real run makes, so a dry run reports every refusal; a dry run
// writes no row and no file (the probe may create the empty staging/ and courses/ folders).
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const config = require('../src/config/env');
const database = require('../src/config/database');
const { verifyPipelineReadiness } = require('../src/config/pipelineReadiness');
const { getStagingRoot } = require('../src/config/uploadRoot');
const { IMAGE_FORMATS } = require('../src/adapters/imageFileStore');
const Community = require('../src/models/Community');
const Course = require('../src/models/Course');
const CourseCategory = require('../src/models/CourseCategory');
const User = require('../src/models/User');
const CourseService = require('../src/services/CourseService');
const { isCommunitySlug } = require('../src/utils/glocalCatalog');
const {
  LESSON_TYPES,
  LEVELS,
  isCoursePublicId,
  isCourseCategorySlug,
  courseUrlProblem,
  instructorLinkProblem
} = require('../src/utils/courseCatalog');
const { parseYoutubeKey } = require('../src/utils/youtube');
const { probeUploadRoot } = require('./lib/probeUploadRoot');

const USAGE =
  'Usage: node scripts/importGlocalCourses.js --glocal <source folder> ' +
  '--categories <category file> --actor <adminId> [--dry-run]';
const COURSES_JSON = 'src/lib/catalog/data/courses.json';
const READINESS_MESSAGE =
  'The course tables are missing; apply sql/upgrades/2026-12-17-courses.sql';
const IMAGE_ROLES = Object.freeze(['thumbnail', 'banner']);
// The image store's own limits (imageFileStore.prepareImage), so the plan refuses what it would.
const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_IMAGE_FRAMES = 128;
const LIMITS = Object.freeze({ title: 255, label: 100, introDuration: 50, text: 65535 });
const KEY_PATTERN = /^[A-Za-z0-9._-]{1,80}$/;
const LANGUAGE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const ICON_PATTERN = /^[a-z0-9_]{1,50}$/;
const MAX_PRICE = 99_999_999.99;
const MAX_SMALLINT = 65_535;

// Values that are placeholders in Glocal's fixture and are not imported (K11, K12, design
// "What moves"). They are reported by course and field.
const DROPPED_COURSE_FIELDS = Object.freeze({
  rating: 'placeholder, not imported (K12)',
  studentsEnrolled: 'placeholder, not imported (K12)',
  maxStudents: 'placeholder, not imported (K12)',
  topics: 'never shown, not imported'
});
const DROPPED_INSTRUCTOR_FIELDS = Object.freeze({
  coursesCount: 'instructor stats are not imported (K11)',
  studentsCount: 'instructor stats are not imported (K11)',
  rating: 'instructor stats are not imported (K11)',
  avatar: 'instructor photos are not imported (K11)'
});
const DROPPED_LESSON_FIELDS = Object.freeze({
  videoUrl: 'placeholder lesson link, not imported',
  thumbnail: 'placeholder lesson thumbnail, not imported'
});
const COURSE_FIELDS = new Set([
  'id',
  'format',
  'communityId',
  'title',
  'description',
  'fullDescription',
  'learningObjectives',
  'prerequisites',
  'requirements',
  'curriculum',
  'instructor',
  'duration',
  'level',
  'language',
  'price',
  'certificate',
  'featured',
  'thumbnail',
  'banner',
  'video',
  'sourceUrl',
  'introVideo',
  ...Object.keys(DROPPED_COURSE_FIELDS)
]);
const INSTRUCTOR_FIELDS = new Set([
  'name',
  'title',
  'bio',
  'affiliation',
  'socialLinks',
  ...Object.keys(DROPPED_INSTRUCTOR_FIELDS)
]);
const SECTION_FIELDS = new Set(['sectionId', 'title', 'duration', 'lessons']);
const LESSON_FIELDS = new Set([
  'lessonId',
  'title',
  'type',
  'duration',
  'isPreview',
  ...Object.keys(DROPPED_LESSON_FIELDS)
]);
const TABLES = Object.freeze([
  'course_categories',
  'courses',
  'course_details',
  'course_languages',
  'course_sections',
  'course_lessons',
  'course_mini_contents',
  'course_images'
]);

// ---- Command line ----

function usageError(message) {
  const error = new Error(`${message}. ${USAGE}`);
  error.exitCode = 2;
  return error;
}

function parseArguments(argv) {
  const options = { glocal: null, categories: null, actor: null, dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    if (name === '--dry-run') options.dryRun = true;
    else if (['--glocal', '--categories', '--actor'].includes(name)) {
      const value = argv[(index += 1)];
      if (value === undefined || value.startsWith('--')) throw usageError(`${name} needs a value`);
      if (name === '--actor') options.actor = Number(value);
      else options[name.slice(2)] = value;
    } else {
      throw usageError(`Unknown argument "${name}"`);
    }
  }
  if (!options.glocal) throw usageError('--glocal is required');
  if (!options.categories) throw usageError('--categories is required');
  if (!Number.isSafeInteger(options.actor) || options.actor <= 0) {
    throw usageError('--actor must be an account id');
  }
  return options;
}

// ---- Reading the source ----

// A course that cannot be imported as it is; the plan reports it and goes on with the others.
class Refusal extends Error {}

function clean(value) {
  return typeof value === 'string' ? value.trim() || null : null;
}

function bilingual(value) {
  if (typeof value === 'string') return { th: clean(value), en: null };
  if (value && typeof value === 'object') return { th: clean(value.th), en: clean(value.en) };
  return { th: null, en: null };
}

function characters(value) {
  return typeof value === 'string' ? [...value].length : 0;
}

// A text that does not fit its column refuses the course, as MySQL would refuse the insert.
function fits(field, value, max) {
  if (value == null) return value;
  const size = max === LIMITS.text ? Buffer.byteLength(value, 'utf8') : characters(value);
  if (size > max) throw new Refusal(`${field} is longer than its column allows (${max})`);
  return value;
}

function fitsPair(field, pair, max) {
  fits(`${field}.th`, pair.th, max);
  fits(`${field}.en`, pair.en, max);
  return pair;
}

function shown(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function readJsonFile(file, label) {
  let bytes;
  try {
    bytes = await fs.readFile(file);
  } catch (error) {
    throw new Error(`Cannot read the ${label} ${file} (${error.code ?? error.message})`);
  }
  try {
    return { bytes, data: JSON.parse(bytes.toString('utf8')) };
  } catch (error) {
    throw new Error(`The ${label} ${file} is not valid JSON (${error.message})`);
  }
}

// The category file holds the K15 rows and the course map. A file that breaks a rule stops the
// run before anything is written: it is the operator's input, not Glocal's.
function readCategoryFile(data, file) {
  const problem = (message) => new Error(`Category file ${file}: ${message}`);
  if (!data || !Array.isArray(data.categories) || data.categories.length === 0) {
    throw problem('needs a non-empty "categories" list');
  }
  if (!data.courses || typeof data.courses !== 'object' || Array.isArray(data.courses)) {
    throw problem('needs a "courses" map of course ID to category slug');
  }
  const categories = data.categories.map((entry, index) => {
    const label = `categories[${index}]`;
    if (!isCourseCategorySlug(entry?.slug)) throw problem(`${label}.slug is not valid`);
    const name = bilingual(entry.name);
    if (!name.th || !name.en) throw problem(`${label}.name needs Thai and English`);
    if (characters(name.th) > LIMITS.title || characters(name.en) > LIMITS.title) {
      throw problem(`${label}.name is too long`);
    }
    const description = bilingual(entry.description);
    if (typeof entry.icon !== 'string' || !ICON_PATTERN.test(entry.icon)) {
      throw problem(`${label}.icon must be a Material Symbols name`);
    }
    if (!Number.isSafeInteger(entry.order)) throw problem(`${label}.order must be a whole number`);
    return {
      slug: entry.slug,
      nameTh: name.th,
      nameEn: name.en,
      descriptionTh: description.th,
      descriptionEn: description.en,
      icon: entry.icon,
      sortOrder: entry.order,
      isPublished: true
    };
  });
  const slugs = categories.map((category) => category.slug);
  if (new Set(slugs).size !== slugs.length) throw problem('a slug is listed twice');
  const courseMap = new Map();
  for (const [publicId, slug] of Object.entries(data.courses)) {
    if (!isCourseCategorySlug(slug)) throw problem(`the category of ${publicId} is not valid`);
    courseMap.set(publicId, slug);
  }
  return { categories, courseMap };
}

// The file under public/ that a Glocal image path names, or null when it is not there. A path
// that leaves public/ (also through a link) counts as missing.
async function locate(publicRoot, relative) {
  const absolute = path.resolve(publicRoot, relative);
  try {
    const realRoot = await fs.realpath(publicRoot);
    const real = await fs.realpath(absolute);
    if (!real.startsWith(`${realRoot}${path.sep}`)) return null;
    if (!(await fs.stat(real)).isFile()) return null;
    return real;
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
    throw error;
  }
}

async function loadSource(glocal) {
  const root = path.resolve(glocal);
  const { bytes, data } = await readJsonFile(path.join(root, COURSES_JSON), 'course source');
  if (!Array.isArray(data)) throw new Error(`${COURSES_JSON} must hold a list`);
  const publicRoot = path.join(root, 'public');
  const sources = [{ file: COURSES_JSON, sha256: sha256(bytes) }];
  // M8: every image file the courses name is hashed as read, so the run can be matched to the
  // verified revision.
  const images = new Map();
  for (const entry of data) {
    for (const role of IMAGE_ROLES) {
      const relative = clean(entry?.[role]);
      if (!relative || images.has(relative)) continue;
      const absolute = await locate(publicRoot, relative);
      images.set(relative, absolute);
      if (absolute) {
        sources.push({
          file: path.posix.join('public', relative),
          sha256: sha256(await fs.readFile(absolute))
        });
      }
    }
  }
  return { courses: data, images, sources };
}

// Same checks as the image store, without writing anything: decode, format, frames, decoded size
// and the re-encoded size.
async function imageProblem(absolute) {
  try {
    const options = { animated: true, limitInputPixels: MAX_IMAGE_PIXELS };
    const metadata = await sharp(absolute, options).metadata();
    const frames = metadata.pages ?? 1;
    const height = metadata.pageHeight ?? metadata.height;
    const pixels = metadata.width * height * frames;
    if (
      !IMAGE_FORMATS[metadata.format] ||
      frames > MAX_IMAGE_FRAMES ||
      !Number.isSafeInteger(pixels) ||
      pixels > MAX_IMAGE_PIXELS
    ) {
      return 'not a supported image';
    }
    const encoded = await sharp(absolute, options).toFormat(metadata.format).toBuffer();
    if (encoded.length > config.upload.maxSize) return 'too large once re-encoded';
    return null;
  } catch {
    return 'not a valid image';
  }
}

// ---- Mapping one Glocal course ----

function wholeNumber(value, field, skip) {
  if (value == null) return null;
  if (Number.isInteger(value) && value >= 0 && value <= MAX_SMALLINT) return value;
  skip(field, value, 'not a whole number the column holds');
  return null;
}

function instructorFields(instructor, skip) {
  const empty = {
    instructorNameTh: null,
    instructorNameEn: null,
    instructorTitleTh: null,
    instructorTitleEn: null,
    instructorAffiliation: null,
    instructorBioTh: null,
    instructorBioEn: null,
    instructorLinks: null
  };
  if (instructor == null) return empty;
  if (typeof instructor !== 'object') {
    skip('instructor', instructor, 'not an object');
    return empty;
  }
  for (const [key, value] of Object.entries(instructor)) {
    if (DROPPED_INSTRUCTOR_FIELDS[key]) {
      if (value != null) skip(`instructor.${key}`, value, DROPPED_INSTRUCTOR_FIELDS[key]);
    } else if (!INSTRUCTOR_FIELDS.has(key)) {
      skip(`instructor.${key}`, value, 'unknown field, not imported');
    }
  }
  const name = fitsPair('instructor.name', bilingual(instructor.name), LIMITS.title);
  const title = fitsPair('instructor.title', bilingual(instructor.title), LIMITS.title);
  const bio = fitsPair('instructor.bio', bilingual(instructor.bio), LIMITS.text);
  const affiliationPair = bilingual(instructor.affiliation);
  const affiliation = fits(
    'instructor.affiliation',
    affiliationPair.en ?? affiliationPair.th,
    LIMITS.title
  );

  // X2: only allow-listed kinds with an https URL; anything else is dropped and reported.
  const links = [];
  const social = instructor.socialLinks;
  const entries = Array.isArray(social)
    ? social.map((link, index) => [String(link?.kind ?? link?.platform ?? index), link?.url])
    : Object.entries(social && typeof social === 'object' ? social : {});
  for (const [kind, url] of entries) {
    if (url == null || url === '') continue;
    const problem = instructorLinkProblem({ kind, url });
    if (problem) skip(`instructor.socialLinks.${kind}`, url, problem);
    else links.push({ kind, url });
  }
  return {
    instructorNameTh: name.th,
    instructorNameEn: name.en,
    instructorTitleTh: title.th,
    instructorTitleEn: title.en,
    instructorAffiliation: affiliation,
    instructorBioTh: bio.th,
    instructorBioEn: bio.en,
    instructorLinks: links.length > 0 ? links : null
  };
}

function learningObjectives(values, skip) {
  if (values == null) return null;
  if (!Array.isArray(values)) {
    skip('learningObjectives', values, 'not a list');
    return null;
  }
  const items = values
    .map((value) => fitsPair('learningObjectives', bilingual(value), LIMITS.text))
    .filter((item) => item.th || item.en);
  return items.length > 0 ? items : null;
}

function languageCodes(values, skip) {
  const codes = [];
  for (const value of Array.isArray(values) ? values : []) {
    if (typeof value !== 'string' || !LANGUAGE_PATTERN.test(value)) {
      skip('language', value, 'not a language code');
    } else if (!codes.includes(value)) {
      codes.push(value);
    }
  }
  return codes;
}

function curriculum(sections, skip) {
  if (!Array.isArray(sections) || sections.length === 0) {
    throw new Refusal('a full course needs at least one section');
  }
  const sectionKeys = new Set();
  const lessonKeys = new Set();
  return sections.map((section, sectionIndex) => {
    const at = `curriculum[${sectionIndex}]`;
    for (const [key, value] of Object.entries(section ?? {})) {
      if (!SECTION_FIELDS.has(key)) skip(`${at}.${key}`, value, 'unknown field, not imported');
    }
    const sectionKey = String(section?.sectionId ?? '');
    if (!KEY_PATTERN.test(sectionKey)) throw new Refusal(`${at}.sectionId is not valid`);
    if (sectionKeys.has(sectionKey)) throw new Refusal(`${at}.sectionId is repeated`);
    sectionKeys.add(sectionKey);
    const title = fitsPair(`${at}.title`, bilingual(section.title), LIMITS.title);
    if (!Array.isArray(section.lessons)) throw new Refusal(`${at}.lessons must be a list`);
    const lessons = section.lessons.map((lesson, lessonIndex) => {
      const lessonAt = `${at}.lessons[${lessonIndex}]`;
      for (const [key, value] of Object.entries(lesson ?? {})) {
        if (DROPPED_LESSON_FIELDS[key]) {
          if (value != null) skip(`${lessonAt}.${key}`, value, DROPPED_LESSON_FIELDS[key]);
        } else if (!LESSON_FIELDS.has(key)) {
          skip(`${lessonAt}.${key}`, value, 'unknown field, not imported');
        }
      }
      const lessonKey = String(lesson?.lessonId ?? '');
      if (!KEY_PATTERN.test(lessonKey)) throw new Refusal(`${lessonAt}.lessonId is not valid`);
      if (lessonKeys.has(lessonKey)) throw new Refusal(`${lessonAt}.lessonId is repeated`);
      lessonKeys.add(lessonKey);
      if (!LESSON_TYPES.includes(lesson.type)) {
        throw new Refusal(`${lessonAt}.type "${lesson.type}" is not a lesson type`);
      }
      const lessonTitle = fitsPair(`${lessonAt}.title`, bilingual(lesson.title), LIMITS.title);
      return {
        lessonKey,
        titleTh: lessonTitle.th,
        titleEn: lessonTitle.en,
        lessonType: lesson.type,
        durationLabel: fits(`${lessonAt}.duration`, clean(lesson.duration), LIMITS.label),
        isPreview: lesson.isPreview === true,
        sortOrder: lessonIndex,
        isPublished: true
      };
    });
    return {
      sectionKey,
      titleTh: title.th,
      titleEn: title.en,
      durationLabel: fits(`${at}.duration`, clean(section.duration), LIMITS.label),
      sortOrder: sectionIndex,
      isPublished: true,
      lessons
    };
  });
}

// The service record for one Glocal course (design "What moves"). Nothing here reads the
// database or the disk. A value that cannot be stored is dropped and reported through `skip`; a
// course that cannot be imported at all throws a Refusal.
function describeCourse(entry, index, { categorySlug, skip }) {
  for (const [key, value] of Object.entries(entry)) {
    if (DROPPED_COURSE_FIELDS[key]) {
      if (value != null) skip(key, value, DROPPED_COURSE_FIELDS[key]);
    } else if (!COURSE_FIELDS.has(key)) {
      skip(key, value, 'unknown field, not imported');
    }
  }
  const isMini = entry.format === 'mini';

  // A course is external only when the URL that will be stored passes the URL rule; a refused URL
  // is reported and leaves a local course.
  let sourceUrl = clean(entry.sourceUrl);
  if (sourceUrl) {
    const problem = courseUrlProblem(sourceUrl);
    if (problem) {
      skip('sourceUrl', sourceUrl, problem);
      sourceUrl = null;
    }
  }
  const deliveryType = isMini ? 'mini' : sourceUrl ? 'external' : 'local';

  let intro = { url: null, duration: null, external: false };
  if (entry.introVideo != null) {
    const url = clean(entry.introVideo.url);
    const problem = url ? courseUrlProblem(url) : 'no URL';
    if (problem) {
      skip('introVideo.url', entry.introVideo.url ?? null, problem);
    } else {
      intro = {
        url,
        duration: fits(
          'introVideo.duration',
          clean(entry.introVideo.duration),
          LIMITS.introDuration
        ),
        external: entry.introVideo.external === true
      };
    }
  }

  const price = entry.price ?? {};
  if (
    typeof price.amount !== 'number' ||
    !Number.isFinite(price.amount) ||
    price.amount < 0 ||
    price.amount > MAX_PRICE
  ) {
    throw new Refusal('price.amount is required');
  }
  const currency = price.currency ?? 'THB';
  if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) {
    throw new Refusal('price.currency is not a currency code');
  }

  let level = entry.level ?? null;
  if (level !== null && !LEVELS.includes(level)) {
    skip('level', level, 'not a known level');
    level = null;
  }

  const title = fitsPair('title', bilingual(entry.title), LIMITS.title);
  if (!title.th && !title.en) throw new Refusal('a title is required');
  const summary = fitsPair('description', bilingual(entry.description), LIMITS.text);
  const full = fitsPair('fullDescription', bilingual(entry.fullDescription), LIMITS.text);
  const prerequisites = fitsPair('prerequisites', bilingual(entry.prerequisites), LIMITS.text);
  const requirements = fitsPair('requirements', bilingual(entry.requirements), LIMITS.text);
  const duration = entry.duration && typeof entry.duration === 'object' ? entry.duration : {};

  let contents = [];
  let sections = [];
  let durationLabel = null;
  if (isMini) {
    if (entry.curriculum != null) throw new Refusal('a mini course has no curriculum');
    const videoKey = parseYoutubeKey(entry.video?.url);
    if (!videoKey) {
      throw new Refusal(
        `a mini course needs a YouTube video (video.url ${shown(entry.video?.url ?? null)})`
      );
    }
    durationLabel = fits('video.duration', clean(entry.video.duration), LIMITS.label);
    contents = [
      {
        position: 1,
        contentType: 'video',
        videoProvider: 'youtube',
        videoKey,
        durationLabel,
        isPublished: true
      }
    ];
  } else {
    if (entry.video != null) skip('video', entry.video, 'only a mini course has a video');
    sections = curriculum(entry.curriculum, skip);
  }

  return {
    publicId: entry.id,
    categorySlug,
    communitySlug: entry.communityId ?? null,
    deliveryType,
    titleTh: title.th,
    titleEn: title.en,
    summaryTh: summary.th,
    summaryEn: summary.en,
    level,
    isFeatured: entry.featured === true,
    isPublished: true,
    sortOrder: index,
    priceAmount: price.amount,
    currency,
    durationHours: wholeNumber(duration.hours, 'duration.hours', skip),
    durationMinutes: wholeNumber(duration.minutes, 'duration.minutes', skip),
    sessionCount: wholeNumber(duration.sessions, 'duration.sessions', skip),
    durationLabel,
    fullDescriptionTh: full.th,
    fullDescriptionEn: full.en,
    prerequisitesTh: prerequisites.th,
    prerequisitesEn: prerequisites.en,
    requirementsTh: requirements.th,
    requirementsEn: requirements.en,
    learningObjectives: learningObjectives(entry.learningObjectives, skip),
    ...instructorFields(entry.instructor, skip),
    hasCertificate: entry.certificate === true,
    sourceUrl,
    introVideoUrl: intro.url,
    introVideoDuration: intro.duration,
    introVideoIsExternal: intro.external,
    languages: languageCodes(entry.language, skip),
    sections,
    contents
  };
}

// ---- The run ----

function emptyRows() {
  return Object.fromEntries(TABLES.map((table) => [table, 0]));
}

function newReport({ dryRun }) {
  return {
    dryRun,
    sources: [],
    categories: { planned: [], inserted: [], existing: [] },
    courses: {
      planned: [],
      inserted: [],
      existing: [],
      refused: [],
      failed: [],
      notAttempted: []
    },
    rows: { planned: emptyRows(), inserted: emptyRows() },
    files: { planned: 0, written: 0 },
    skipped: [],
    warnings: [],
    reconciliation: [],
    stagedLeft: []
  };
}

async function checkReadiness() {
  try {
    await database.withDatabaseRead((tx) =>
      verifyPipelineReadiness({ tx, imageRetirementEnabled: false })
    );
  } catch (error) {
    if (error.code !== 'PIPELINE_SCHEMA_NOT_READY') throw error;
    throw new Error(`${READINESS_MESSAGE} (${error.cause?.message ?? error.message})`);
  }
}

async function loadActor(actorId) {
  const account = await database.withDatabaseRead((tx) => User.findById(actorId, { tx }));
  if (!account || account.role !== 'admin') {
    throw new Error(`Actor ${actorId} must be an active admin account`);
  }
  return { userId: account.userId, role: account.role };
}

// What exists already: categories by slug, courses by public ID, and the named communities.
async function readExisting({ slugs, publicIds, communitySlugs }) {
  return database.withDatabaseRead(async (tx) => {
    const categories = new Map(
      (await CourseCategory.findBySlugs(slugs, { tx })).map((row) => [row.slug, row])
    );
    const courses = await Course.findIdsByPublicIds(publicIds, { tx });
    const communities = new Map();
    for (const slug of communitySlugs)
      communities.set(slug, await Community.findBySlug(slug, { tx }));
    return { categories, courses, communities };
  });
}

function countPlanned(rows, record, images) {
  rows.courses += 1;
  rows.course_details += 1;
  rows.course_languages += record.languages.length;
  rows.course_sections += record.sections.length;
  rows.course_lessons += record.sections.reduce(
    (total, section) => total + section.lessons.length,
    0
  );
  rows.course_mini_contents += record.contents.length;
  rows.course_images += images.length;
}

async function plan({ source, categoryFile, report }) {
  const { categories, courseMap } = categoryFile;
  const entries = source.courses;
  const publicIds = entries.map((entry) => entry?.id).filter(isCoursePublicId);
  const slugs = [...new Set([...categories.map((row) => row.slug), ...courseMap.values()])];
  const communitySlugs = [
    ...new Set(entries.map((entry) => entry?.communityId).filter(isCommunitySlug))
  ];
  const existing = await readExisting({ slugs, publicIds, communitySlugs });

  for (const category of categories) {
    const found = existing.categories.get(category.slug);
    if (!found) {
      report.categories.planned.push(category.slug);
      report.rows.planned.course_categories += 1;
    } else {
      report.categories.existing.push(category.slug);
    }
  }
  const knownCategories = new Set([
    ...categories.map((row) => row.slug),
    ...existing.categories.keys()
  ]);
  for (const [slug, row] of existing.categories) {
    if (!row.isPublished) {
      report.warnings.push(`category ${slug} exists and is not published: its courses stay hidden`);
    }
  }

  const planned = [];
  const seen = new Set();
  for (const [index, entry] of entries.entries()) {
    const publicId = typeof entry?.id === 'string' ? entry.id : String(entry?.id);
    const refuse = (reason) => report.courses.refused.push({ publicId, reason });
    if (!entry || typeof entry !== 'object' || !isCoursePublicId(entry.id)) {
      refuse('the course ID is not valid');
      continue;
    }
    if (seen.has(publicId)) {
      refuse('the course ID is listed twice');
      continue;
    }
    seen.add(publicId);
    if (existing.courses.has(publicId)) {
      report.courses.existing.push(publicId);
      continue;
    }
    const categorySlug = courseMap.get(publicId);
    if (!categorySlug) {
      refuse('no category mapping in the category file');
      continue;
    }
    if (!knownCategories.has(categorySlug)) {
      refuse(`unknown category ${categorySlug}`);
      continue;
    }
    const communitySlug = entry.communityId ?? null;
    if (communitySlug !== null) {
      const community = isCommunitySlug(communitySlug)
        ? existing.communities.get(communitySlug)
        : null;
      if (!community) {
        refuse(`unknown community ${shown(communitySlug)}`);
        continue;
      }
      // Every course is inserted published, and K14 would hide it at once.
      if (community.status !== 'active') {
        refuse(`community ${communitySlug} is not active`);
        continue;
      }
    }

    const skipped = [];
    const skip = (field, value, reason) =>
      skipped.push({ publicId, field, value: value == null ? null : shown(value), reason });
    let record;
    try {
      record = describeCourse(entry, index, { categorySlug, skip });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      refuse(error.message);
      continue;
    }

    const images = [];
    for (const role of IMAGE_ROLES) {
      const relative = clean(entry[role]);
      if (!relative) continue;
      const absolute = source.images.get(relative);
      const problem = absolute ? await imageProblem(absolute) : 'missing file';
      if (problem) skip(role, relative, problem);
      else images.push({ role, relative, absolute });
    }

    report.skipped.push(...skipped);
    report.courses.planned.push(publicId);
    countPlanned(report.rows.planned, record, images);
    report.files.planned += images.length;
    planned.push({ publicId, record, images });
  }
  return planned;
}

// The image store hard-links, so each source file is copied into the upload root's staging
// folder first: directly in it, under a new name, created exclusively.
async function stage(absolute) {
  const extension = path.extname(absolute).toLowerCase();
  const target = path.join(
    getStagingRoot(),
    `course_import_${process.pid}_${crypto.randomUUID()}${extension}`
  );
  try {
    await fs.copyFile(absolute, target, fs.constants.COPYFILE_EXCL);
  } catch (error) {
    // Only a copy this call created may be removed; EEXIST means the name was someone else's.
    if (error.code !== 'EEXIST') await fs.unlink(target).catch(() => {});
    throw error;
  }
  return { path: target, originalname: path.basename(absolute) };
}

// The staged copies this run made for one course and the store did not commit (a commit moves
// the copy, so it is gone already).
// One that cannot be removed is reported (and fails the run) rather than stopping it.
async function removeStaged(paths, report) {
  for (const staged of paths) {
    try {
      await fs.unlink(staged);
    } catch (error) {
      if (error.code !== 'ENOENT') report.stagedLeft.push(`${staged} (${error.code ?? 'ERROR'})`);
    }
  }
}

function isDuplicateKey(error) {
  return error?.code === 'ER_DUP_ENTRY' || error?.errno === 1062;
}

async function importPlanned({ actor, item, report }) {
  const staged = [];
  try {
    const images = [];
    for (const image of item.images) {
      const file = await stage(image.absolute);
      staged.push(file.path);
      images.push({ role: image.role, stagedFile: file });
    }
    const result = await CourseService.importCourse({
      actorId: actor.userId,
      course: item.record,
      images
    });
    if (result.status === 'existing') {
      report.courses.existing.push(item.publicId);
      return;
    }
    const inserted = report.rows.inserted;
    inserted.courses += 1;
    inserted.course_details += 1;
    inserted.course_languages += result.counts.languages;
    inserted.course_sections += result.counts.sections;
    inserted.course_lessons += result.counts.lessons;
    inserted.course_mini_contents += result.counts.contents;
    inserted.course_images += result.counts.images;
    report.files.written += result.counts.images;
    report.courses.inserted.push(item.publicId);
  } catch (error) {
    // A refusal before the transaction carries no outcome: nothing was written.
    const outcome = error.importOutcome ?? null;
    report.courses.failed.push({
      publicId: item.publicId,
      error: error.message,
      code: error.code ?? null,
      // Another run inserted the same key first; running again reports it as existing.
      retryable: isDuplicateKey(error),
      outcome
    });
    if (outcome?.status === 'needs reconciliation') report.reconciliation.push(outcome);
  } finally {
    await removeStaged(staged, report);
  }
}

async function runImport(options) {
  const log = options.log ?? console.log;
  const report = newReport({ dryRun: options.dryRun === true });

  // Nothing is written before the tables, the actor, the source and the upload root have passed
  // their checks; a dry run makes the same checks.
  await checkReadiness();
  const actor = await loadActor(options.actor);

  const categoryPath = path.resolve(options.categories);
  const categoryJson = await readJsonFile(categoryPath, 'category file');
  const categoryFile = readCategoryFile(categoryJson.data, categoryPath);
  const source = await loadSource(options.glocal);
  report.sources = [...source.sources, { file: categoryPath, sha256: sha256(categoryJson.bytes) }];
  log(formatSources(report.sources));

  await probeUploadRoot({ folder: 'courses' });
  const planned = await plan({ source, categoryFile, report });

  if (!report.dryRun) {
    let categories;
    try {
      categories = await CourseService.importCategories({ categories: categoryFile.categories });
    } catch (error) {
      // No course is attempted without its categories.
      if (error.commitOutcomeUnknown) {
        error.message =
          `NEEDS RECONCILIATION: the commit outcome of the categories is unknown (${error.message}). ` +
          'Check course_categories before running the import again.';
      }
      throw error;
    }
    report.categories.inserted = categories.inserted;
    report.categories.existing = categories.existing;
    report.rows.inserted.course_categories = categories.inserted.length;
    for (const [position, item] of planned.entries()) {
      await importPlanned({ actor, item, report });
      // With a commit outcome unknown the database may be unreachable; stop and reconcile first.
      if (report.reconciliation.length > 0) {
        report.courses.notAttempted = planned.slice(position + 1).map((rest) => rest.publicId);
        break;
      }
    }
  }
  log(formatReport(report));
  return report;
}

// ---- Report ----

function formatSources(sources) {
  return [
    'Source files (SHA-256):',
    ...sources.map((entry) => `  ${entry.sha256}  ${entry.file}`)
  ].join('\n');
}

function listed(values) {
  return values.length > 0 ? ` (${values.join(', ')})` : '';
}

function reconciliationLines(report) {
  if (report.reconciliation.length === 0) return [];
  return [
    '!!! NEEDS RECONCILIATION: the commit outcome of these courses is unknown. Their files were',
    '!!! kept. Check whether each course row exists before running the import again.',
    ...report.reconciliation.map(
      (outcome) =>
        `!!!   ${outcome.publicId} (course id ${outcome.courseId ?? 'unknown'}); kept files: ` +
        `${outcome.keptFiles.join(', ') || 'none'}`
    )
  ];
}

function formatReport(report) {
  const { categories, courses, rows } = report;
  const lines = [
    ...reconciliationLines(report),
    `${report.dryRun ? 'DRY RUN: nothing was written. ' : ''}Glocal course import (insert only)`,
    formatSources(report.sources),
    `Categories planned: ${categories.planned.length}${listed(categories.planned)}`,
    ...(report.dryRun
      ? []
      : [`Categories inserted: ${categories.inserted.length}${listed(categories.inserted)}`]),
    `Categories that already exist (kept as they are): ${categories.existing.length}${listed(categories.existing)}`,
    `Courses planned: ${courses.planned.length}${listed(courses.planned)}`,
    ...(report.dryRun
      ? []
      : [`Courses inserted: ${courses.inserted.length}${listed(courses.inserted)}`]),
    `Courses that already exist (kept as they are): ${courses.existing.length}${listed(courses.existing)}`,
    `Courses refused: ${courses.refused.length}`,
    ...courses.refused.map((entry) => `  REFUSED ${entry.publicId}: ${entry.reason}`),
    `Courses failed: ${courses.failed.length}`,
    ...courses.failed.map((entry) => {
      const outcome = entry.outcome
        ? `; ${entry.outcome.status}, removed files: ${entry.outcome.removedFiles.length}, ` +
          `kept files: ${entry.outcome.keptFiles.length}`
        : '; nothing was written';
      return (
        `  FAILED ${entry.publicId}: ${entry.error}` +
        `${entry.retryable ? ' (another run inserted it first; run again)' : ''}${outcome}`
      );
    }),
    ...(courses.notAttempted.length > 0
      ? [`Courses not attempted: ${courses.notAttempted.length}${listed(courses.notAttempted)}`]
      : []),
    'Rows planned:',
    ...Object.entries(rows.planned).map(([table, total]) => `  ${table}: ${total}`),
    ...(report.dryRun
      ? []
      : [
          'Rows inserted:',
          ...Object.entries(rows.inserted).map(([table, total]) => `  ${table}: ${total}`)
        ]),
    `Files planned: ${report.files.planned}${report.dryRun ? '' : `; written: ${report.files.written}`}`,
    `Skipped values: ${report.skipped.length}`,
    ...report.skipped.map(
      (entry) =>
        `  ${entry.publicId} ${entry.field}${entry.value === null ? '' : ` "${entry.value}"`}: ${entry.reason}`
    ),
    ...(report.warnings.length > 0
      ? [`Warnings: ${report.warnings.length}`, ...report.warnings.map((text) => `  ${text}`)]
      : []),
    ...(report.stagedLeft.length > 0
      ? [
          `Staged copies this run could not remove: ${report.stagedLeft.length}`,
          ...report.stagedLeft.map((text) => `  ${text}`)
        ]
      : []),
    ...reconciliationLines(report)
  ];
  return lines.join('\n');
}

// A refused or failed course, one that needs reconciliation, or a staged copy left behind makes
// the run fail.
function exitCodeFor(report) {
  const { refused, failed } = report.courses;
  return refused.length > 0 ||
    failed.length > 0 ||
    report.reconciliation.length > 0 ||
    report.stagedLeft.length > 0
    ? 1
    : 0;
}

async function main(argv) {
  const report = await runImport(parseArguments(argv));
  process.exitCode = exitCodeFor(report);
}

if (require.main === module) {
  main(process.argv.slice(2))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = error.exitCode ?? 1;
    })
    .finally(() => database.closePool());
}

module.exports = { runImport, parseArguments, formatReport, exitCodeFor };
