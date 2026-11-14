# NetZero Courses API Proposal

**Status** Draft for review. Based on the local Glocal and NetZero source trees.

**Goal** Serve the Glocal course catalog and details from NetZero's main Express API and MySQL database. Store courses, sections, lessons and lesson content as related records from the first schema upgrade. Add real registration and content delivery for confirmed, locally managed courses.

**Ownership** NetZero owns the new API, course records and any enrollment data. Glocal owns the course pages, bundled assets and community catalog. Chula XL Hub handles its own course delivery and registration. Use the [NetZero architecture](../../GENERAL_ARCHITECTURE.md), the [Glocal architecture](../../../../glocal-project/docs/GENERAL_ARCHITECTURE.md), general-architecture `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c` and Superpowers 7.0.1. The NetZero server owns this proposal.

## What the dummy does today

Glocal's public `#/courses` and `#/courses/:id` read a bundled JSON file through `getAllCourses` and `getCourseById`. The list shows the first featured course, or the first result if none is featured. NetZero's existing browser `/courses` page links to that Glocal catalog. [Glocal data service](../../../../glocal-project/glocal-client/src/api/dataService.js) · [Glocal catalog page](../../../../glocal-project/glocal-client/src/pages/Courses/Courses.jsx) · [NetZero link page](../../../netzero-client/src/pages/Courses/Courses.jsx)

| Fixture | Behavior to support |
| --- | --- |
| `course-002` | Featured mini lesson with a public YouTube embed, a 57-minute display label and no community association. |
| `course-001` | Free DOT DOT workshop, attached to `dot-dot-cafe-community`, with four sections, twelve lesson outlines and a sample capacity of 50. Enroll and Save only change React state. The accordion gets `enrolled={false}` and displays labels and locks. The video links repeat the same placeholder, and the lesson thumbnails and reading/quiz bodies are unavailable in the fixture. |
| `chulaxl-CXLHUB00003` | Thai on Campus shows an outline and opens Chula XL Hub for the course and preview. Glocal has no local enrollment record for it. |

[Fixture](../../../../glocal-project/glocal-client/src/data/courses.json) · [Course detail](../../../../glocal-project/glocal-client/src/pages/CourseDetail/CourseDetail.jsx) · [Enrollment card](../../../../glocal-project/glocal-client/src/components/course/EnrollmentCard/EnrollmentCard.jsx)

The community detail page also consumes courses from the same fixture. Its related cards currently expect `slug`, `name` and a string duration. The actual course contract supplies `id`, `title` and structured duration. The mock search, counts and course-by-community helper are exported without current callers. [Related cards](../../../../glocal-project/glocal-client/src/components/common/CommunityDetailView/CommunityDetailView.jsx) · [Mock helpers](../../../../glocal-project/glocal-client/src/api/dataService.js)

## Proposed catalog routes

| Method and path | Response and behavior |
| --- | --- |
| `GET /api/v1/courses` | Public. `data: { courses, total }`, where `total` counts matching published courses before pagination. Default `limit=20`, max 100, `offset=0`. Sort by `sort_order`, then `id`. Each summary supplies the list's title, description, level, languages, delivery format, thumbnail or public mini video, duration, price, featured flag, objectives and optional display stats. |
| `GET /api/v1/courses/:courseId` | Public. `data: { course }` with the summary fields plus localized detail text, instructor, banner, provider/intro link, certificate flag and ordered section/lesson outlines as applicable. Return `404` for missing or unpublished IDs. Glocal can resolve the community from `communityId` if a caller needs the community object. |

Use NetZero's `success`, `message`, `data`, `timestamp` envelope. Validate IDs and bounded query inputs with Joi, returning `400` for malformed values. Carry the mock filters `communityId`, `level`, `featured`, `language`, and `cuOnly` into the list contract. Parse boolean query values explicitly. `cuOnly=true` retains the mock's `community_id IS NULL` predicate. Combine filters with AND. Bind validated MySQL `LIMIT` and `OFFSET` as decimal strings. Public responses expose the mini video and approved provider links. Lesson outlines contain IDs, titles, types, display durations and preview flags. [NetZero route composition](../../../netzero-server/server.js) · [Response helper](../../../netzero-server/src/middleware/response.js)

## Proposed MySQL storage

```mermaid
erDiagram
    courses ||--o| course_details : describes
    courses ||--o{ course_languages : supports
    courses ||--o{ course_sections : contains
    course_sections ||--o{ course_lessons : groups
    course_lessons ||--o{ course_lesson_contents : contains
```

| Table | Keys and data |
| --- | --- |
| `courses` | `id BIGINT UNSIGNED` internal primary key and unique `public_id VARCHAR(80)` with `ascii_bin` collation for the existing course URLs. Store nullable Glocal `community_id`, bilingual title and summary, `delivery_type` (`mini`, `local`, `external`), level, featured flag, publication status, sort order, price and currency, nullable rating, thumbnail, duration and session count. The mini lesson's public video URL and duration label live here because the catalog uses them. Keep Glocal asset paths relative. |
| `course_details` | `course_id` is both primary key and foreign key. Store bilingual full description, prerequisites and requirements, ordered learning objectives, instructor profile, banner, certificate indicator, and approved external course or intro links. Small display-only groups such as instructor social links and objectives can use validated JSON. |
| `course_languages` | One row per teaching language. Primary key `(course_id, language_code)`, with reverse index `(language_code, course_id)` for catalog filtering. Store `sort_order` for display. Teaching language and catalog translation are independent. |
| `course_sections` | Internal primary key, `course_id` foreign key, `section_key`, bilingual title, duration label, sort order and publication state. Unique `(course_id, section_key)`. |
| `course_lessons` | Internal primary key, `course_id`, `section_id`, `lesson_key`, bilingual title, type, duration label, `is_preview`, sort order and publication state. Unique `(course_id, lesson_key)`. The composite foreign key `(course_id, section_id)` references the unique `(course_id, id)` on `course_sections`, so a lesson always belongs to a section in its own course. |
| `course_lesson_contents` | Internal primary key, `lesson_id` foreign key, `position`, `content_type` and publication state. Unique `(lesson_id, position)`. Initial payload types are a video with a provider and media reference or a reading with localized body text. Validate the required fields for each type. Store private media references here and resolve them after access checks. Quiz lesson outlines can be stored immediately. |

Keep sort order separate from public section and lesson keys. The API emits the fixture's numeric `sectionId` and `lessonId`, case-sensitive string course `id`, and `{ th, en }` fields. Map the delivery type to `format: 'mini'` for the mini lesson and `format: 'full'` for the other courses. Preserve labels such as `13 February`, `4:45` and `10 questions` as display strings. Use nullable `studentsEnrolled` until NetZero has an authoritative count. Default new course, section, lesson and content rows to unpublished. Use restrictive foreign keys and publication changes for normal catalog removal. A multi-table import writes each course and its children in one transaction.

The mini course uses its course-level public embed. DOT DOT and Thai on Campus supply five sections and 24 lesson outlines in total. The workshop's placeholder video links stay out of the content import. Thai on Campus retains its approved external links. Production content rows can be populated when approved native assets or reading bodies are available.

### Query and content access boundaries

- Page courses before loading related data. Use `EXISTS` for the language filter and apply the same predicates to the total. Fetch languages for the returned page in one batch. Use indexes on `(is_published, sort_order, id)` and `(community_id, is_published, sort_order, id)`. The list can project objectives from the one-to-one detail row.
- Fetch one published course's outline with indexed, ordered section and lesson reads, then assemble the nested response. Use indexes on `(course_id, is_published, sort_order, id)` for sections and `(section_id, is_published, sort_order, id)` for lessons. The list and detail queries omit lesson content payloads.
- When native content is available, add `GET /api/v1/courses/:courseId/lessons/:lessonId/content`. Resolve the lesson key within the requested local course and require the course, section, lesson and returned blocks to be published. Return `data: { lessonId, contents }` with blocks in position order. Missing or unpublished resources return `404`. Allow anonymous requests for a lesson marked as a preview. Other native lessons require the active caller's enrollment, with `401` for a missing session and `403` for an ineligible caller. Use the NetZero session through Glocal's BFF for protected reads. Resolve private media to short-lived delivery URLs after authorization and set `Cache-Control: private, no-store` on protected responses. Public YouTube links remain suitable for public material.

## Implementation sequence

1. **Prepare schema and data.** Add matching numbered CREATE and INSERT definitions for the six tables under `netzero-server/sql/seed/` in foreign-key order. Pick free ordinals at execution after checking the integration target. The separate federation worktree already uses 18–27. Put demo fixture rows in `sql/seed/dev/insert/` and load them explicitly into a disposable database for verification. Add a reviewed additive SQL upgrade for an existing database. Check the effective target schema first and retain the upgrade until it is applied and verified. The running local `netzero_dev` volume requires an explicit schema upgrade and the app account has DML privileges. Production presets start empty until catalog rows and media are approved. [Canonical seed](../../../netzero-server/sql/seed/README.md) · [Shared local database](../../../../docs/server/LOCAL-DEVELOPMENT-DATABASE.md)
2. **Build the two public reads.** Add `routes/courseRoutes.js`, `validators/courseValidator.js`, `controllers/CourseController.js`, `services/CourseService.js` and `models/Course.js` under `netzero-server/src/`. Register the resource alongside the other mounts in `netzero-server/server.js`. Use function exports, `validateRequest`, `asyncHandler`, `sendSuccess` and typed application errors. Put publication and catalog rules in the service and parameterized queries and row mapping in the model.
3. **Verify the backend on disposable MySQL.** Add focused Jest/Supertest route tests for exact IDs, filters, pagination and envelope, invalid input, `404` for missing/unpublished rows, and a safe error on SQL failure. Replay fresh CREATE files and test the additive upgrade against an existing baseline. Test reused section and lesson keys across courses, rejection of cross-course section attachment and orphan rows, deterministic ordering, Unicode, empty native content and counts with several child rows. Verify that an unpublished section or lesson is omitted and that the public projection excludes content payloads. Run `npm test -- --runInBand` from `netzero-server` and smoke-test the two routes at the normal `server.js` mount.
4. **Wire Glocal after the reads pass.** Use a course adapter on Glocal's unauthenticated NetZero transport with `GLOCAL_API_BASE_URL` set to the actual NetZero service, and verify CORS from the Glocal origin. Feed list, detail and community related cards from NetZero. Use `communityId` for related lookup, fix card links and labels to use `id`, localized `title` and formatted duration, and handle the related-course request independently of community/product display. Keep hash URLs and localized rendering. Show the local workshop as an informational listing until real registration is available. Run the Glocal build and verify the three delivery paths, deep links, and distinct loading, empty, unavailable and missing states. Confirm the NetZero API and approved records are available in the target environment before switching the Glocal readers. [NetZero transport](../../../../glocal-project/glocal-client/src/api/client.js)

## Follow-on for real enrollment

The DOT DOT record is the only fixture with a local Enroll button. Confirm that the workshop actually accepts registration and confirm its capacity and enrollment window before enabling writes. Use a `course_enrollments` table with `course_id`, `user_id` and `enrolled_at`, foreign keys to the internal `courses.id` and NetZero `users.id`, and a composite primary key `(course_id, user_id)`. Add `is_enrollment_open`, nullable `max_students` and nullable `enrollment_closes_at` to the course. Count actual rows for `studentsEnrolled` on locally managed courses. Permit this operation only on eligible free local courses.

| Method and path | Response and behavior |
| --- | --- |
| `GET /api/v1/courses/:courseId/enrollment` | Authenticated caller's enrollment or `null`. Resolve the user from their NetZero session. |
| `PUT /api/v1/courses/:courseId/enrollment` | Authenticated, idempotent free registration with an empty request body. `201` for creation and `200` with the existing record on retry. `409` for a new registration to a closed, full or ineligible course. |

Return `401` for unauthenticated requests, `403` for a disabled account and `404` for a missing or unpublished course. Use `withTransaction` to lock the course row before checking an existing enrollment and counting seats, then insert on the same connection. All writes that change registration eligibility or capacity need to serialize on the same course row. Verify a duplicate retry, concurrent requests for the final seat, disabled or unrelated accounts, and rollback. In Glocal, use fixed same-origin BFF endpoints and its NetZero session slot, with the existing mutation protection. Test enrollment on reload and after switching users. The current shared-sign-in code has local evidence and separate public rollout status. [NetZero database helper](../../../netzero-server/src/config/database.js) · [Glocal BFF routes](../../../../glocal-project/glocal-bff/src/routes/bffRoutes.js)

When implementing the native lesson-content endpoint, verify anonymous previews, enrolled and unenrolled callers, disabled accounts, unpublished content, cross-course lesson lookups, and delivery URL expiry. Course authoring, saved courses, progress, quiz submissions, payment and certificate issuance require separate requirements.
