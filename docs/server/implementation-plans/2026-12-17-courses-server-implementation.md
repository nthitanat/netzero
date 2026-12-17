# Courses API and Glocal course import: server implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** Complete. Executed 2026-12-17 on branch `courses`, merged as `c815e62` and released to production ([record](../architecture-logs/code-changes/2026-12-17-courses.md)). As built, the public reads live in `GlocalCourseService` / `glocalCourseValidator` (the convention check's naming), and `CourseService` holds the image lookup and the import writes.

**Goal:** NetZero stores course categories, courses, curricula, mini course content and course images, serves them to Glocal through three public catalog routes and one image route, imports Glocal's bundled courses insert-only, and is released to production.

**Architecture:** Nine new tables (design §Storage) behind one additive upgrade. SQL lives in five models. `CourseService` owns visibility, the public reads, the image lookup and the import's insert-only writes. `GlocalCourseController` and `courseSerializer` shape the JSON. `CourseController.sendCourseImage` serves files through the shared image pipeline. A one-time script, `scripts/importGlocalCourses.js`, calls the service. The rollout tasks run the development import, the merge, the production schema, the release and the production import.

**Tech Stack:** Node 24, Express 4, mysql2, Joi, Sharp 0.33.5, Jest 29 with supertest, `node:test` MySQL suites (`NETZERO_TEST_MYSQLD`), MySQL 8.4.5.

**Spec:** [Courses design](2026-11-12-courses-api.md) (approved 2026-12-17; decisions K1–K15). It builds on the [community profiles design](2026-12-17-community-profiles-and-glocal-netzero-only-design.md) (U1–U11, C1–C18). The [Glocal plan](../../../../glocal-project/docs/client/implementation-plans/2026-12-17-glocal-netzero-courses.md) depends on this one.

## Global Constraints

- **Architecture rules:**
  - general-architecture `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c`, and the NetZero [architecture guide](../../GENERAL_ARCHITECTURE.md).
  - `node tests/architecture/checkApiConventions.cjs` and `--routes` pass after every task.
  - `routeInventory.txt` lists every new route.
- **Layers:**
  - a route file imports only its controller, its validator, middleware and config;
  - controllers call services, and services call models and adapters;
  - SQL lives only in models;
  - every public read runs inside `withDatabaseRead(…, context)`, and every write inside `withTransaction`.
- **`/api/v1` compatibility:** no existing route, table, column or response field changes. The only new paths are `/api/v1/glocal/course-categories`, `/api/v1/glocal/courses`, `/api/v1/glocal/courses/:courseId` and `/api/v1/courses/:courseId/images/:imageId`.
- **Text:** Thai and English column pairs. An empty text is stored as `NULL`, never `''`. Each language falls back to the other only in public reads.
- **Canonical seed:**
  - one CREATE file and one comment-only INSERT file per table, numbered `36-course_categories.sql` … `44-course_mini_contents.sql`;
  - no development SQL fixture: development is loaded by the import (design §Seeds);
  - one upgrade, `sql/upgrades/2026-12-17-courses.sql`, which only creates tables.
- **Images:**
  - every file goes through `imageFileStore` via `adapters/courseImageStorage.js`, at `courses/<courseId>/<role>/<role>_<uuid>.<ext>`;
  - metadata rows are the source of truth;
  - files are created exclusively and never overwritten;
  - URLs come from `imageUrl` with `?v=<version>`.
- **Visibility (K14):** a course is public only when all of these hold: `courses.is_published = 1`, `course_categories.is_published = 1`, and `(courses.community_id IS NULL OR communities.status = 'active')`. The same predicate applies to the lists, the detail, the category counts and the image files.
- **Production (U11, K8, user 2026-12-17):**
  - never remove or replace an existing file under `/srv/netzero`; only create new ones;
  - never update or delete an existing production row; only insert;
  - the import never issues an `UPDATE` or `DELETE`.
- **Settings:** no new setting on either side (design R4, R10).
- **Where work happens:**
  - branch `courses` in `.worktrees/netzero-courses`; commit by path;
  - the main checkout is never switched (P4);
  - never edit on the branch: `docs/server/implementation-plans/2026-11-12-courses-api.md`, this plan, or either `CURRENT.md` plan index (P5).
- **Tests are self-contained (P2):** no test reads `../glocal-project`.
- **MySQL suites must really run (P1):** every `tests/courses/*.test.cjs`, `tests/communities/*.test.cjs` and `tests/pipeline/*.test.cjs` command runs as `NETZERO_TEST_MYSQLD=/opt/homebrew/bin/mysqld node --test --test-concurrency=1 <file>`, one file at a time. A suite reported as skipped counts as a failure, in the red step too.
- **Audit rulings (safe defaults, 2026-12-17):**
  - the import removes files it created only when the rollback is certain, never when the commit outcome is unknown;
  - production must equal development by normalized payload, not only by counts;
  - no `UPDATE` of any kind runs without the user's explicit approval.

## Review Focus

- **A crawler asks for an unknown or malformed course ID** (`/api/v1/glocal/courses/..%2F`, a 200-character ID, `course-999`): the response is `400` for a malformed ID, or `404` for a well-formed unknown one. The detail path is charged to the catalog budget only when `isCoursePublicId` accepts the segment. Tests: Task 4 `malformed and unknown ids` and `apiAdmission.test.js` `course detail budget`.
- **A course's community is archived after the import:** the course disappears from the lists, the detail and the category counts, and its image returns `404` at once. Tests: Task 4 `archived community hides the course`, and Task 5 `image of an archived community course is 404`.
- **The import runs again, or after a run that stopped half-way:**
  - the second run inserts nothing;
  - a stopped run left only whole courses, so the next run inserts the missing courses;
  - pre-existing rows and files are unchanged.

  Tests: Task 7 `second run inserts nothing`, `a failed course leaves nothing and the next run completes it`, and `existing rows and files are untouched`.
- **A stored URL is `java\tscript:…`, `data:…`, `http://…`, `https://user:pw@…` or a bare handle:** the import refuses it, reports it and imports the course without it. Tests: Task 2 `courseUrlProblem` cases, and Task 7 `bad URLs are skipped and reported`.
- **A published course has no children of its kind, or a mini course has sections:** the database or the service refuses the write. Tests: Task 1 `outline guard`, and Task 6 `publish invariant`.

---

## File map

| File | Responsibility |
| --- | --- |
| `netzero-server/sql/seed/create/36-course_categories.sql` … `44-course_mini_contents.sql`, the matching `insert/` files, `sql/seed/README.md` | Canonical schema |
| `netzero-server/sql/upgrades/2026-12-17-courses.sql` | Live upgrade: create only |
| `netzero-server/src/config/pipelineReadiness.js` | Readiness probes for the nine tables |
| `netzero-server/src/utils/courseCatalog.js` | Constants, `isCoursePublicId`, `isCourseCategorySlug`, `courseUrlProblem`, `instructorLinkProblem` |
| `netzero-server/src/models/{CourseCategory,Course,CourseImage,CourseCurriculum,CourseMiniContent}.js` | Course SQL |
| `netzero-server/src/adapters/courseImageStorage.js` | Course image paths over `imageFileStore` |
| `netzero-server/src/services/CourseService.js` | Visibility, public reads, image lookup, import writes |
| `netzero-server/src/controllers/{GlocalCourseController,CourseController,courseSerializer}.js` | HTTP mapping and JSON |
| `netzero-server/src/validators/courseValidator.js` | Request schemas |
| `netzero-server/src/routes/{glocalCourseRoutes,courseRoutes}.js`, `server.js` | Routes and mounts |
| `netzero-server/src/middleware/apiAdmission.js` | Catalog and image budgets |
| `netzero-server/scripts/lib/probeUploadRoot.js` (moved out of `importGlocalCommunities.js`), `scripts/importGlocalCourses.js`, `scripts/data/glocal-course-categories.json` | The import |
| `tests/courses/*.test.cjs`, `tests/courses/fixtures/` | Isolated MySQL suites |

---

### Task 1: Schema, upgrade and readiness

**Files:**
- Create: `sql/seed/create/36-course_categories.sql`, `37-courses.sql`, `38-course_images.sql`, `39-course_details.sql`, `40-course_languages.sql`, `41-course_sections.sql`, `42-course_lessons.sql`, `43-course_lesson_contents.sql`, `44-course_mini_contents.sql`, and the matching `sql/seed/insert/` files (comment only: `-- No preset <table>.`).
- Create: `sql/upgrades/2026-12-17-courses.sql`.
- Create: `tests/courses/fixtures/production-2026-12-17-parents.sql`: the schema-only DDL of `users` and `communities`, taken from the newest `~/NetZero-production-backups/*/database.sql`. DDL only: no rows, no secrets.
- Modify: `src/config/pipelineReadiness.js`, `sql/seed/README.md` (45 tables; files 36–44; "courses come from the import, not a fixture").
- Test: `tests/courses/schema.test.cjs`.

**Interfaces:**
- Produces: the tables exactly as design §Storage, with these exact choices:
  - `course_categories.slug` and `courses.public_id` are `varchar(80) CHARACTER SET ascii COLLATE ascii_bin`.
  - CHECKs:
    - `REGEXP_LIKE(slug, '^[a-z0-9]+(-[a-z0-9]+)*$', 'c')`;
    - `REGEXP_LIKE(public_id, '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$', 'c')`;
    - `REGEXP_LIKE(icon, '^[a-z0-9_]+$', 'c')`;
    - `REGEXP_LIKE(video_key, '^[A-Za-z0-9_-]{11}$', 'c')`.
  - `courses`:
    - `level enum('beginner','intermediate','advanced')`;
    - `currency char(3) NOT NULL DEFAULT 'THB'`;
    - `rating decimal(2,1) NULL`;
    - `outline_kind varchar(10) GENERATED ALWAYS AS (if(delivery_type = 'mini','mini','curriculum')) STORED`;
    - `UNIQUE KEY uq_courses_outline (id, outline_kind)`;
    - CHECK `is_published = 0 OR category_id IS NOT NULL`.
  - `course_sections.outline_kind` is `varchar(10) GENERATED ALWAYS AS ('curriculum') STORED NOT NULL`, and `course_mini_contents.outline_kind` is `varchar(10) GENERATED ALWAYS AS ('mini') STORED NOT NULL`, each with the same character set and collation as `courses.outline_kind` (table default `utf8mb4_0900_ai_ci`). Each has FK `(course_id, outline_kind) REFERENCES courses (id, outline_kind) ON DELETE RESTRICT ON UPDATE RESTRICT`.
  - Every course-structure foreign key is `RESTRICT`. `course_images.uploaded_by` → `users(id)` is `ON DELETE SET NULL`, as in `community_images`.
  - `course_images`: `fixed_role varchar(20) GENERATED ALWAYS AS (if(role in ('thumbnail','banner'), role, NULL)) STORED`, and `UNIQUE (course_id, fixed_role)`.
  - `course_mini_contents` CHECK:

    ```
    (content_type = 'video' AND video_provider IS NOT NULL AND video_key IS NOT NULL
       AND body_th IS NULL AND body_en IS NULL)
    OR (content_type = 'reading' AND video_key IS NULL AND video_thumbnail_image_id IS NULL
       AND (body_th IS NOT NULL OR body_en IS NOT NULL))
    ```

    `course_lesson_contents` uses the same CHECK on its own columns.
  - `learning_objectives` and `instructor_links` are `json NULL`.
- Readiness: `verifyPipelineReadiness` selects one column from each of the nine tables: `slug`, `public_id`, `relative_path`, `banner_image_id`, `language_code`, `section_key`, `lesson_key`, `content_type` (lesson contents) and `video_key` (mini contents).

- [ ] **Step 1: Write the failing schema test** in `tests/courses/schema.test.cjs`, using `tests/support/isolatedMysql.cjs`:
  - `canonical files create every course table`: the nine names appear in `SHOW TABLES`.
  - `outline guard`:
    - a `course_sections` row for a `mini` course fails with `ER_NO_REFERENCED_ROW_2`;
    - a `course_mini_contents` row for a `local` course fails the same way;
    - changing a course that has sections to `delivery_type 'mini'` fails with `ER_ROW_IS_REFERENCED_2`.
  - `published course needs a category`: `is_published 1` with a NULL `category_id` fails with `ER_CHECK_CONSTRAINT_VIOLATED`.
  - `pattern checks`:
    - `public_id 'a/b'`, slug `'A'`, icon `'Eco'` and `video_key 'short'` each fail the CHECK;
    - `public_id 'chulaxl-CXLHUB00003'` succeeds.
  - `one thumbnail and one banner`: a second `thumbnail` row for the same course fails with `ER_DUP_ENTRY`.
  - `an image of another course is refused`: setting `course_details.thumbnail_image_id` to course 2's image fails with `ER_NO_REFERENCED_ROW_2`.
  - `content type check`: a `reading` row with a `video_key`, and a `video` row with `body_th`, each fail the CHECK.
  - `readiness requires the course tables`: for each of the nine tables, rename it, and `verifyPipelineReadiness` rejects with `PIPELINE_SCHEMA_NOT_READY`; rename it back.
  - `upgrade matches canonical`: apply the upgrade to a database built from `production-2026-12-17-parents.sql`. Compare the `information_schema` columns, indexes, foreign keys and CHECKs of the nine tables with a canonical build. A second apply changes nothing, and the parents' DDL is byte-identical before and after (`SHOW CREATE TABLE`).
- [ ] **Step 2: Run** `NETZERO_TEST_MYSQLD=/opt/homebrew/bin/mysqld node --test --test-concurrency=1 tests/courses/schema.test.cjs`. Expected: FAIL, because the tables are missing.
- [ ] **Step 3: Write the canonical files, the upgrade and the readiness probes.**
  - The upgrade's header follows `2026-12-17-community-profiles.sql`: purpose, design link, rollout order, "safe to apply twice".
  - It runs one preflight `SELECT COUNT(*)` on `communities` and `users`, then `CREATE TABLE IF NOT EXISTS` for each table in file order. Nothing else.
- [ ] **Step 4: Prove the engine-specific DDL on 8.4.5 (D4).**
  - Start `docker run --rm -d --name nz-courses-845 -e MYSQL_ALLOW_EMPTY_PASSWORD=1 -p 33845:3306 mysql:8.4.5`.
  - Apply `create/*.sql`, then repeat the outline-guard and CHECK statements from Step 1 by hand. Expected: the same errors.
  - Stop the container.
  - Mutation check (P1): drop the `(course_id, outline_kind)` foreign key from `41-course_sections.sql`, and confirm `outline guard` fails. Then revert.
  - If either engine rejects the guard, apply the fallback:
    - drop the `outline_kind` columns and keys;
    - `CourseService.importCourse` checks, inside its transaction and after inserting the children, that a mini course has no sections and a full course has no mini items (`CONFLICT` otherwise);
    - Task 6 gains the test `outline guard (service)`;
    - R1 and R5 run a read-only query and expect 0 rows: `SELECT c.id FROM courses c WHERE (c.delivery_type = 'mini' AND EXISTS (SELECT 1 FROM course_sections s WHERE s.course_id = c.id)) OR (c.delivery_type <> 'mini' AND EXISTS (SELECT 1 FROM course_mini_contents m WHERE m.course_id = c.id))`;
    - the future editor must lock the course row `FOR UPDATE` before changing `delivery_type`;
    - record the change in the SDD ledger and the canonical record, not in this plan.
- [ ] **Step 5: Run** the schema test, `node --test tests/communities/profiles-schema.test.cjs` and `npm test --prefix netzero-server -- --runInBand`. Expected: PASS.
- [ ] **Step 6: Commit** with `git commit -m "Add course tables, upgrade and readiness" -- <files>`.

### Task 2: Course helpers and the URL rule

**Files:**
- Create: `src/utils/courseCatalog.js`, `src/utils/courseCatalog.test.js`.

**Interfaces:**
- Produces:
  - `LEVELS`, `DELIVERY_TYPES` (`['mini','local','external']`), `IMAGE_ROLES` (`['thumbnail','banner','video_thumbnail']`), `LESSON_TYPES` (`['video','reading','quiz']`) and `COURSE_PUBLIC_ID_PATTERN`.
  - `isCoursePublicId(value): boolean`: a string, at most 80 characters, matching the pattern.
  - `isCourseCategorySlug(value): boolean`, which reuses `isCommunitySlug` from `utils/glocalCatalog.js`.
  - `courseUrlProblem(value): string | null`, which is `validateLinkValue('website', value)` from `utils/communityLinks.js`: https only, no credentials, no control characters or whitespace, at most 500 characters.
  - `instructorLinkProblem({ kind, url }): string | null`. The kind must be in `LINK_KINDS` and must not be `phone` or `email` (no contact details, X3). The `url` must pass `courseUrlProblem`: every instructor link is an https URL, so the contract's `{ kind, url }` always holds a link (C1, X2).

- [ ] **Step 1: Write failing tests:**
  - `isCoursePublicId` accepts `course-001` and `chulaxl-CXLHUB00003`.
  - It refuses `''`, `-a`, `a--b`, `a/b`, `..`, `a b`, an 81-character string and non-strings.
  - `courseUrlProblem` returns null for `https://chulaxlhub.com/courses/CXLHUB00003`.
  - It returns a reason for `java\tscript:alert(1)`, `javascript:alert(1)`, `data:text/html,x`, `http://example.org`, `https://user:pw@example.org`, `@handle`, ` https://example.org` and a 501-character URL.
  - `instructorLinkProblem` refuses the kinds `email` and `phone`, unknown kinds, and a `line` value `@handle` (not a URL).
- [ ] **Step 2: Run** `npm test --prefix netzero-server -- src/utils/courseCatalog.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it again. Expected: PASS. Mutation checks (P1), each reverted afterwards:
  - change the 80 to 800, and confirm a test fails;
  - drop the `phone`/`email` refusal, and confirm a test fails;
  - make `courseUrlProblem` return null for control characters, and confirm the `java\tscript:` case fails.
- [ ] **Step 5: Commit.**

### Task 3: Course models

**Files:**
- Create: `src/models/CourseCategory.js`, `Course.js`, `CourseImage.js`, `CourseCurriculum.js`, `CourseMiniContent.js`.
- Test: `tests/courses/models.test.cjs` (isolated MySQL).

**Interfaces** (every function takes `{ tx }`; SQL only, no policy; rows are camelCase objects; `limit` and `offset` are bound as decimal strings as in `CommunityProfile.findPublished`):

**Reads:**
- `CourseCategory.listPublicWithCounts({ limit, offset }, { tx })` → `[{ categoryId, slug, nameTh, nameEn, descriptionTh, descriptionEn, icon, sortOrder, courseCount }]`. It returns only published categories with `courseCount > 0`, where the count uses the K14 predicate. The order is `sort_order, id`.
- `Course.listPublic({ limit, offset, categorySlug, communitySlug, level, featured, language, cuOnly }, { tx })` → course rows joined with category slug and names, and community slug and names (or null). The K14 predicate applies, ordered by `course_categories.sort_order, courses.sort_order, courses.id`.
  - `language` filters through `course_languages`.
  - `cuOnly` means `community_id IS NULL`.
- `Course.findPublicByPublicId(publicId, { tx })` → the same row shape plus every `course_details` column, or null.
- `Course.listLanguages(courseIds, { tx })` → `[{ courseId, languageCode }]` ordered by `sort_order`.
- `CourseImage.findForCourses(courseIds, { tx })` → `[{ courseId, imageId, role, relativePath, mimetype, width, height, altTh, altEn, version }]`, in one query.
- `CourseImage.findPublic({ courseId, imageId }, { tx })` → the image row only when its course passes K14, otherwise null.
- `CourseCurriculum.listPublished(courseId, { tx })` → sections, each with its published lessons, ordered by `sort_order, id`.
- `CourseMiniContent.listPublished(courseId, { tx })` → published items ordered by `position`.

**Inserts** (insert only; no update or delete function exists in any course model):
- `CourseCategory.insert({ slug, nameTh, nameEn, descriptionTh, descriptionEn, icon, sortOrder, isPublished })` → id.
- `CourseCategory.findBySlugs(slugs)`.
- `Course.insert({ publicId, categoryId, communityId, deliveryType, titleTh, titleEn, summaryTh, summaryEn, level, isFeatured, isPublished, sortOrder, priceAmount, currency, durationHours, durationMinutes, sessionCount, durationLabel })` → id.
- `Course.findIdsByPublicIds(publicIds)` → `Map<publicId, id>`.
- `Course.insertDetails({ courseId, ...detail columns })`.
- `Course.insertLanguages(courseId, codes)`.
- `CourseImage.insert({ courseId, role, relativePath, mimetype, size, width, height, altTh, altEn, uploadedBy })` → id.
- `CourseCurriculum.insertSection({ courseId, sectionKey, titleTh, titleEn, durationLabel, sortOrder, isPublished })` → id.
- `CourseCurriculum.insertLesson({ courseId, sectionId, lessonKey, titleTh, titleEn, lessonType, durationLabel, isPreview, sortOrder, isPublished })` → id.
- `CourseMiniContent.insert({ courseId, position, contentType, videoProvider, videoKey, durationLabel, bodyTh, bodyEn, isPublished })` → id.
- `Course.countPublishedChildren(courseId, { tx })` → `{ outlineKind, publishedChildren }`.

- [ ] **Step 1: Write failing tests:**
  - `visibility needs all three parts`: seed four courses, each failing one part (unpublished course, unpublished category, archived community) and one passing. Only the passing one is listed, found by public ID, counted, and has its image returned by `findPublic`.
  - `categories without public courses are hidden`.
  - `list order is category order, course order, id`.
  - `filters`: each of `categorySlug`, `communitySlug`, `level`, `featured`, `language` and `cuOnly`.
  - `images are read in one query` (spy on `tx.execute`: one call for three courses).
  - `unpublished sections, lessons and mini items are left out`.
- [ ] **Step 2: Run** `node --test --test-concurrency=1 tests/courses/models.test.cjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** The K14 predicate is one SQL fragment constant in `Course.js` (`PUBLIC_COURSE_SQL`), and `CourseCategory` and `CourseImage` reuse it.
- [ ] **Step 4: Run.** Expected: PASS. Mutation check (P1): remove each of the three parts of `PUBLIC_COURSE_SQL` in turn, and confirm `visibility needs all three parts` fails each time. Then revert.
- [ ] **Step 5: Commit.**

### Task 4: Public catalog routes

**Files:**
- Create: `src/services/CourseService.js` (reads), `src/controllers/GlocalCourseController.js`, `src/controllers/courseSerializer.js`, `src/validators/courseValidator.js`, `src/routes/glocalCourseRoutes.js`, `src/routes/glocalCourseRoutes.test.js`, `tests/courses/catalog.test.cjs`.
- Modify:
  - `server.js`: mount `glocalCourseRoutes` at `${base}/glocal`, after `glocal/communities` and before `glocalRoutes`;
  - `src/middleware/apiAdmission.js` and `apiAdmission.test.js`;
  - `tests/architecture/routeInventory.txt`.

**Interfaces:**
- **Service:**
  - `listCategories({ filters: { limit, offset } }, context)`;
  - `listCourses({ filters }, context)` → rows with `languages[]` and `thumbnail` (image or null);
  - `getCourse({ publicId }, context)` → the row with `languages`, `images` (thumbnail, banner, video thumbnails by id), and `curriculum` or `contents`. An unknown or hidden ID throws `applicationError('NOT_FOUND', 'Course not found')`.
- **Serializer** (`courseSerializer.js`): `serializeCategory`, `serializeCourseSummary` and `serializeCourseDetail` give the contract table of design §Public catalog API exactly.
  - `format` is `'mini'` for `delivery_type 'mini'` and `'full'` otherwise.
  - `price.amount` is `Number(price_amount)`.
  - `rating` and `studentsEnrolled` are always `null` in phase 1.
  - `thumbnail` and `banner` are the versioned `imageUrl({ path: '/courses/<id>/images/<imageId>', version })`, or null.
  - `duration` is `{ hours?, minutes?, sessions? }` (keys present only when not null) for a full course, and `{ label }` for a mini course.
  - Text is `{ th, en }` with fallback. Nullable text is `null` when both languages are null.
  - `instructor` is null when both name columns are null.
  - `contents` items are `{ type: 'video', provider: 'youtube', videoKey, duration, thumbnail }` or `{ type: 'reading', body }`.
- **Validator** (`courseValidator.js`):
  - `catalogQuery`: `limit` and `offset` as in `glocalCommunityValidator`, plus optional `categorySlug` and `communitySlug` (`isCourseCategorySlug`), `level` (from `LEVELS`), `featured` and `cuOnly` (booleans), and `language` (`/^[a-z]{2}$/`);
  - `categoryQuery`: `limit` and `offset`;
  - `courseParams`: `courseId` with `isCoursePublicId`;
  - `courseImageParams`: `courseId` and `imageId`, positive integers up to 15 digits.
- **Routes:** `GET /course-categories`, `GET /courses` and `GET /courses/:courseId`. Each is `validateRequest(…)` → `asyncHandler(GlocalCourseController.…)`. Each controller calls `setPublicCatalogCache(res)` and `sendSuccess(res, { message, data, count? })`, with `count` on the lists.
- **Admission:**
  - `isPublicCatalogRead` adds `base + '/glocal/course-categories'` and `base + '/glocal/courses'`;
  - the prefix `base + '/glocal/courses/'` qualifies only when `isCoursePublicId` accepts the rest.

- [ ] **Step 1: Write failing tests:**
  - Route tests with a mocked service:
    - `validates the list query`: `limit=0` and `level=expert` give `400`;
    - `malformed and unknown ids`: `/courses/a%2Fb` and an 81-character ID give `400`, and a service `NOT_FOUND` gives `404` JSON;
    - `sends the public cache header` (`public, max-age=60`).
  - `apiAdmission.test.js`:
    - `course catalog reads use the catalog budget` for the three paths;
    - `course detail budget` for `/glocal/courses/..` and an 81-character ID, which use the general budget.
  - `tests/courses/catalog.test.cjs` (MySQL with `createHttpFixture`):
    - `lists categories with counts`;
    - `lists published courses in order`;
    - `detail of a full course has curriculum and no contents`;
    - `detail of a mini course has contents and no curriculum`;
    - `archived community hides the course` (list, detail `404`, and the category count drops);
    - `draft community page does not hide the course` (K14, Q5);
    - `no account fields`: walk every payload and assert there is no `email`, `phone`, `userId` or `uploadedBy` key (X3);
    - `price is a number`;
    - `empty text is null and falls back`.
- [ ] **Step 2: Run** the route test and the catalog test. Expected: FAIL.
- [ ] **Step 3: Implement.** The detail is read with one query per table inside one `withDatabaseRead`.
- [ ] **Step 4: Run** the suite, both MySQL tests, `node tests/architecture/checkApiConventions.cjs` and `--routes`. Expected: PASS. Mutation check: remove the `isCoursePublicId` test in `apiAdmission.js` and confirm `course detail budget` fails. Then revert.
- [ ] **Step 5: Commit.**

### Task 5: Course image route

**Files:**
- Create: `src/adapters/courseImageStorage.js`, `src/adapters/courseImageStorage.test.js`, `src/controllers/CourseController.js`, `src/routes/courseRoutes.js`, `src/routes/courseRoutes.test.js`.
- Modify:
  - `CourseService.js`: add `getPublicImage`;
  - `server.js`: mount `courseRoutes` at `${base}/courses`;
  - `apiAdmission.js` and its test;
  - `routeInventory.txt`.

**Interfaces:**
- **Adapter:** `commitUpload({ file, courseId, role })` → `{ storagePath, mimetype, size, width, height }`, which commits under `courses/<courseId>/<role>/` with prefix `<role>`. Also exported: `ROLES`, `resolveStoragePath`, `discardStoredImage` and `discardUploads`. It registers a retired-name pattern for `courses` the way `communityImageStorage.js` does.
- **Service:** `getPublicImage({ courseId, imageId }, context)` → `{ filePath, mimetype, version }`. When `CourseImage.findPublic` returns null, it throws `NOT_FOUND 'Image not found'`.
- **Routes:**
  - `GET /:courseId/images/:imageId`: `privateNoStore` → `validateRequest({ params: courseImageParams, query: imageVersionQuery })` → `asyncHandler(CourseController.sendCourseImage)`;
  - `OPTIONS /:courseId/images/:imageId`: `imageOptions`.
- **Controller:** `sendCourseImage` mirrors `CommunityProfileController.sendPublicImage`, with `sendImage(res, next, { image, missingMessage: 'Image file not found' })`.
- **Admission:** `IMAGE_PATHS` gains `/^\/courses\/[1-9]\d{0,14}\/images\/[1-9]\d{0,14}$/`.

- [ ] **Step 1: Write failing tests:**
  - adapter:
    - `commits under courses/<id>/<role>/ with a generated name`;
    - `refuses an unknown role`;
    - `never replaces an existing file` (a stubbed UUID collides, and the commit rejects with `EEXIST`);
  - routes:
    - `serves a public course image` (`200`, image type, `public, max-age=`, `nosniff`);
    - `HEAD and OPTIONS`;
    - `404 JSON with no-store for a hidden course`;
    - `bad ids are 400`;
  - MySQL (`tests/courses/catalog.test.cjs`):
    - `image of an archived community course is 404`;
    - `image of an unpublished course or category is 404`;
  - `apiAdmission.test.js`: `course images use the image budget` for `GET`, `HEAD` and `OPTIONS`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the suite, the MySQL tests and the convention check with `--routes`. Expected: PASS. Mutation check: make `getPublicImage` skip `findPublic` and use the raw row, and confirm the `404` tests fail. Then revert.
- [ ] **Step 5: Commit.**

### Task 6: Insert-only import writes

**Files:**
- Modify: `src/services/CourseService.js`.
- Test: `tests/courses/import-service.test.cjs` (MySQL).

**Interfaces:**
- `importCategories({ categories }, context)` → `{ inserted: string[], existing: string[] }`. It runs in one `withTransaction`. It inserts each slug that `CourseCategory.findBySlugs` doesn't return, and never touches an existing one. A category that has `isPublished` needs a Thai and an English name; otherwise it throws `VALIDATION_ERROR`.
- `importCourse({ actorId, course, images }, context)` → `{ status: 'inserted' | 'existing', courseId, counts: { sections, lessons, contents, images, languages } }`.
  - `course` is the normalized record built by the script (Task 7), with `categorySlug` and `communitySlug`.
  - `images` is `[{ role, stagedFile: { path, originalname }, altTh, altEn }]`.
  - When the public ID already exists, it returns `'existing'` and writes nothing.
  - Otherwise, inside one `withTransaction`, in order:
    1. `Course.insert`, with the final `isPublished`, to get the course ID.
    2. Commit each image file through `courseImageStorage.commitUpload`, and insert its image row.
    3. `insertDetails` (with the image IDs) and `insertLanguages`.
    4. The sections and lessons, or the mini items.
    5. Check the publish invariant with `Course.countPublishedChildren`: a published course needs `publishedChildren ≥ 1`, or the call throws `CONFLICT 'A published course needs published content'`.
    6. Commit.
  - On error, the transaction rolls back.
    - If `error.commitOutcomeUnknown` is set (see `withTransaction.js`), no file is removed. The course ID and the committed paths are reported as `needs reconciliation`, and the run exits 1.
    - Otherwise, the files this call committed are removed with `discardStoredImage`, and every removed path is listed in the report.
    - No other file is ever removed.
  - It refuses (`VALIDATION_ERROR`) in these cases:
    - an unknown category or community slug;
    - a community that is not `active` when the course is published;
    - a mini course with sections, or a full course with contents;
    - any URL failing `courseUrlProblem`;
    - any instructor link failing `instructorLinkProblem`.
- No function in `CourseService` issues `UPDATE` or `DELETE` SQL (M2). A test enforces this.

- [ ] **Step 1: Write failing tests:**
  - `imports a full course with curriculum and images`;
  - `imports a mini course with a video item`;
  - `an existing public id is kept and nothing is written`;
  - `publish invariant`: a published full course with no sections is refused, with no rows and no files left;
  - `a failure after files are committed removes only those files` (force `insertLanguages` to throw; earlier unrelated files under `courses/` are unchanged);
  - `a lost commit acknowledgement keeps the files`: inject `{ commitOutcomeUnknown: true }` as `CommunityProfileService.images.test.js` does; the files remain and the result names them;
  - `archived community refuses a published course`;
  - `no UPDATE or DELETE`: run a full import with a `tx.execute` spy, and assert that no statement matches `/^\s*(UPDATE|DELETE|REPLACE|INSERT\b[^;]*ON DUPLICATE)/i`. Also scan the source text of `CourseService.js` and the five course models for those keywords.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 7: Import script

**Files:**
- Create:
  - `scripts/lib/probeUploadRoot.js`: move `PROBE_HINTS` and `probeUploadRoot` out of `importGlocalCommunities.js`, and import them back there. It becomes `probeUploadRoot({ folder = 'communities' })`, so the community import is unchanged and the course import passes `'courses'`. The probe may create the empty `courses/` folder (a new creation, never a change). The dry-run test compares the file list, not directories;
  - `scripts/importGlocalCourses.js`;
  - `scripts/data/glocal-course-categories.json`;
  - `tests/courses/import.test.cjs`;
  - `tests/courses/fixtures/glocal/`: `src/lib/catalog/data/courses.json` (one mini, one full with two sections, one external with a banner) and three small images under `public/images/…`;
  - `tests/courses/fixtures/categories.json`.
- Test: `tests/communities/import.test.cjs` must still pass unchanged.

**Interfaces:**
- **CLI:** `node scripts/importGlocalCourses.js --glocal <source folder> --categories <file> --actor <adminId> [--dry-run]`. There is no `--replace`. Unknown arguments exit `2` with usage.
- **Category file** (`glocal-course-categories.json`):
  - `{ categories: [{ slug, name: { th, en }, description: { th, en } | null, icon, order }], courses: { "<publicId>": "<categorySlug>" } }`;
  - it holds exactly the K15 rows (`community-sustainability` / `eco` / 1, `social-enterprise` / `handshake` / 2, `languages` / `translate` / 3);
  - its course map is `course-001 → community-sustainability`, `course-002 → social-enterprise` and `chulaxl-CXLHUB00003 → languages`.
- **Order of a run:**
  1. Parse the arguments.
  2. Check readiness (`verifyPipelineReadiness` in a read). If it fails, stop with "course tables are missing; apply sql/upgrades/2026-12-17-courses.sql" (M9).
  3. Load the actor, who must be an active `admin`.
  4. Read the source and print its SHA-256 per file (M8).
  5. Run `probeUploadRoot({ folder: 'courses' })`, also in a dry run (M4).
  6. Plan. The plan step runs every check the real run makes, so the dry run reports every failure:
     - the category and community slugs exist;
     - a published course's community is `active`;
     - every source image decodes (Sharp metadata);
     - every URL and instructor link passes its rule.
  7. On a real run, `importCategories`, then `importCourse` per course in source order. Each source image is copied into `getStagingRoot()` first.
  8. Print the report.
- **Mapping** (design §What moves):

  | Course field | Source |
  | --- | --- |
  | `deliveryType` | `format === 'mini'` → `mini`; a `sourceUrl` → `external`; otherwise `local` |
  | `summary` | `description` |
  | `durationLabel` (mini) | `video.duration` |
  | the mini item | `{ type: 'video', videoKey: parseYoutubeKey(video.url), durationLabel: video.duration }` |
  | `sortOrder` | the source index |
  | sections | `sectionKey = String(sectionId)`; `durationLabel = duration` |
  | lessons | `lessonKey = String(lessonId)`; `lessonType = type` (refused if not in `LESSON_TYPES`); `durationLabel = duration`; `isPreview` |
  | instructor | name, title, bio and affiliation; `socialLinks` entries become `instructorLinks` when `instructorLinkProblem` passes |
  | image roles | `thumbnail` → `thumbnail`; `banner` → `banner` |

  - Every course, section, lesson, mini item and category is inserted published.
  - Dropped and reported:
    - lesson `videoUrl` and `thumbnail`;
    - `rating`, `studentsEnrolled`, `maxStudents` and `topics`;
    - instructor `coursesCount`, `studentsCount`, `rating` and `avatar`;
    - missing image files, and images that fail to decode or validate (the course is imported without that image);
    - bad URLs (dropped, and the course is still imported);
    - a course with no category mapping (not imported, reported).
- **Report:**
  - planned and inserted counts per table, and per-file SHA-256;
  - existing categories and courses (kept);
  - the skipped values by course ID and field;
  - the exit code is `0`, or `1` when any course failed.

- [ ] **Step 1: Write failing tests:**
  - `dry run reports counts and writes nothing`: row counts, the `files/` tree and `staging/` are unchanged, and the planned counts are 3 categories and 3 courses;
  - `imports categories, courses, curriculum, mini content and images`;
  - `second run inserts nothing`: identical row counts, and an identical file tree (path, size, inode);
  - `a failed course leaves nothing and the next run completes it`: inject a failure on the second course, rerun, and all three are present;
  - `existing rows and files are untouched`: pre-seed one category with a different name, one unrelated course and a file under `courses/`; after the run, their bytes, rows and inode are identical;
  - `placeholder lesson links and thumbnails are dropped and reported`;
  - `bad URLs are skipped and reported`;
  - `an image used twice gets two rows and two files` (I8);
  - `a missing image is reported, not fatal`;
  - `an image that does not decode is reported and the course is still imported`;
  - `the dry run reports an inactive community`;
  - `refuses when the course tables are missing`;
  - `stops before writing when the upload root probe fails` (make `staging/` unwritable);
  - `refuses a non-admin actor`.
- [ ] **Step 2: Run** `node --test --test-concurrency=1 tests/courses/import.test.cjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the import tests and `node --test --test-concurrency=1 tests/communities/import.test.cjs`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 8: Documents

**Files:**
- Modify:
  - `docs/GENERAL_ARCHITECTURE.md`: a "Courses" paragraph covering the tables, K14 visibility, the image route, and the import as the only writer in phase 1;
  - `docs/server/DOCKER-AND-DEPLOYMENT-GUIDE.md`: the course import procedure, the readiness probes, and the request-budget note (raise `CATALOG_RATE_LIMIT_MAX_REQUESTS` before the catalog grows past about 20 public courses);
  - `.env.*.example` only if a check requires them (no new setting is expected).

- [ ] **Step 1:** Write the documents.
- [ ] **Step 2:** Run `bash scripts/jenkins-ci.sh` in the worktree. Expected: exit 0.
- [ ] **Step 3: Commit.**

---

## Rollout

Each step must pass before the next starts. This follows design §Rollout 1–13. The Glocal plan's tasks run between R1 and R2.

### R1: Development schema and import

- [ ] Back up development to `~/NetZero-dev-backups/<timestamp>-before-courses/`: a MySQL 8.4.5 dump, a tar of `netzero-server/files`, and `SHA256SUMS`.
- [ ] Apply `sql/upgrades/2026-12-17-courses.sql` to `netzero_dev`, twice. The second apply is a no-op.
- [ ] Run the NetZero stack from `.worktrees/netzero-courses` with the workspace's development compose command. Check `/health` and readiness.
- [ ] Make the source folder. Run `git -C glocal-project archive 4e97eca src/lib/catalog/data public/images/courses public/images/branding/asem-lifelong-learning.png` into a new scratchpad folder. Compare each file's SHA-256 with `tests/deployment/fixtures/glocal-source-manifest.json` at `4e97eca`: `courses.json` is listed as `src/data/courses.json`.
- [ ] Copy the source folder into the container, then run inside it: `importGlocalCourses.js --dry-run` (expected: 3 categories, 3 courses, 0 existing), the real run, and the re-run (expected: inserts nothing).
- [ ] **Checks:**
  - the three routes return the K15 categories (counts 1/1/1) and three courses;
  - every image URL in the payloads returns `200 image/*` with `?v=`;
  - an unknown ID gives `404`;
  - the files are under `netzero-server/files/courses/` only.
- [ ] If the outline-guard fallback was taken (Task 1), run its verification query. Expected: 0 rows.
- [ ] Save the normalized payloads of the three routes and each course detail to `~/NetZero-dev-backups/<timestamp>-before-courses/catalog-payloads.json`. Normalize by replacing the public base with `<base>`.
- [ ] If import code changes after R1 (for example after the final review), redo R1 in development only: drop the nine course tables, remove `netzero-server/files/courses/`, apply the upgrade, run the import, and save the payloads again.

### R2: Development end to end

- [ ] With the Glocal branch running against development NetZero (Glocal plan): every course page and every category through `https://glocal.localhost:3022/glocal/courses` renders. Unknown IDs give `404`. `?category=` deep links work. The network log shows only NetZero image URLs (no `img.youtube.com`, no `/glocal/images/courses`).
- [ ] Glocal no longer contains `courses.json` or `public/images/courses/`.
- [ ] Run the final whole-branch review across both repositories (design §Process P3).

### R3: Merge

- [ ] Run every MySQL suite under `tests/courses`, `tests/communities` and `tests/pipeline` per the Global Constraints rule, and record the pass counts. No suite may be skipped.
- [ ] Run `bash scripts/jenkins-ci.sh` (NetZero), and Glocal's `npm test`, `npm run typecheck`, `npm run check:deployment` and `npm run build` with the catalog settings unset. All must be green.
- [ ] Fast-forward `main` in both repositories and push. Rebuild the development stacks from `main`. Remove the worktrees after the durable records exist.
- [ ] Glocal release hold: Glocal `main` is not released to production until R5's checks pass.

### R4: Production preflight, backup, schema and release

- [ ] Connect the VPN (workspace notes). Read-only preflight:
  - the readiness probes pass;
  - the API user can create `staging/`, and hard links work on `/srv/netzero`;
  - no course table exists;
  - record that the proxy body limit is still 1 MB (not needed in phase 1);
  - `dot-dot-cafe-community` is `active`;
  - record the effective `CATALOG_RATE_LIMIT_MAX_REQUESTS` (the budget note assumes 600).
- [ ] Back up to `~/NetZero-production-backups/<timestamp>-before-courses/`:
  - a MySQL 8.4.5 dump through the tunnel;
  - exact row counts;
  - the `/srv/netzero` file list with SHA-256 values (a list only, as in the community release: this release creates files and never changes one);
  - `SHA256SUMS` for the dump and the lists.

  Restore the dump into a disposable `mysql:8.4.5` container, and rehearse the upgrade there twice in the Bangkok time zone. Every existing table's count stays unchanged.
- [ ] Apply the upgrade to production through the tunnel. The running API stays healthy.
- [ ] Release NetZero `main` with the host runner (`deploy-backend`, then `check`). Confirm the Jenkins job and the running container's revision. The three routes answer with empty lists.

### R5: Production import

- [ ] Fresh baseline (R7): exact counts for every table, and a manifest of every file under `/srv/netzero` (path, size, mtime, inode, SHA-256).
- [ ] Copy the R1 source archive into a new `~/glocal-import-4e97eca` on the host with `tar` over SSH (plain `mkdir`). Check the SHA-256 values again there, then copy it into the API container at `/tmp/glocal-import-4e97eca`, never under the upload root.
- [ ] Run the import: the dry run first (expected: 0 existing, 3 categories and 3 courses planned, no failures, or stop and ask), then the real run, then the re-run (expected: inserts nothing). Any `needs reconciliation` line stops the rollout until it is decided with the user.
- [ ] Prove insert-only (R9):
  - every pre-import file is byte- and inode-identical;
  - new files are only under `courses/`;
  - `staging/` is empty;
  - only the nine course tables grew;
  - every other table's count is unchanged;
  - the backup account can read the new files.
- [ ] NetZero checks (R6):
  - the three routes;
  - every image URL starts with `https://engagement.chula.ac.th/netzero-api/api/v1/courses/`, carries `?v=`, and returns `200 image/*`;
  - the normalized payloads equal R1's development payloads (E2). Any difference stops the Glocal release;
  - if the outline-guard fallback was taken, its verification query returns 0 rows;
  - an unknown ID gives `404`;
  - both budgets apply;
  - every count matches the inventory (3 categories, 3 courses, 5 languages, 5 sections, 24 lessons, 1 mini item, and 3 images and files), or the difference is explained.

### R6: Glocal release and close-out

- [ ] Release Glocal `main` through the Glocal plan's candidate and proxy switch (R11, R12). The previous release stays the rollback target.
- [ ] Rollback order, if needed: Glocal first (the previous release, still on its port), then NetZero. The previous API ignores the course tables, so the tables and files stay.
- [ ] Close-out (R13):
  - write `docs/server/architecture-logs/code-changes/2026-12-17-courses.md`, the canonical record, linked from the NetZero client index and from Glocal's client and server indexes;
  - rewrite superseded statuses in place, including the design status, both plans and the three `CURRENT.md` files;
  - remove the disposable databases, and close the tunnels and the VPN;
  - list what was kept: the previous Glocal release, the import source and the backups.
