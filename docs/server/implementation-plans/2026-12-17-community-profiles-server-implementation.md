# Community profiles, shared image pipeline and Glocal import: server implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** NetZero stores, edits and serves every community page's content and images through one image pipeline shared with products and events, imports Glocal's bundled content, and is released to production.

**Architecture:** New community tables and a reworked `community_members` (section 5 of the design). A shared file store, upload parser, URL builder and retirement table replace the product-only pieces, and products and events move onto them. A profile service and a public Glocal community catalog sit beside the existing community service. A one-time import script calls the services. Rollout tasks R1–R6 run the development import, merge, production schema, release and production import.

**Tech Stack:** Node 24, Express 4, mysql2, Joi, Multer 2.5.0, Sharp 0.33.5, Jest 29 with supertest, `node:test` MySQL suites (`NETZERO_TEST_MYSQLD`), MySQL 8.4.5.

**Spec:** [Design](2026-12-17-community-profiles-and-glocal-netzero-only-design.md). The [NetZero client plan](../../client/implementation-plans/2026-12-17-community-profiles-client-implementation.md) and the [Glocal client plan](../../../../glocal-project/docs/client/implementation-plans/2026-12-17-glocal-netzero-only-catalog.md) depend on this one.

## Global Constraints

- general-architecture `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c`; NetZero [architecture guide](../../GENERAL_ARCHITECTURE.md); the API convention check (`node tests/architecture/checkApiConventions.cjs`, with `--routes`) must pass after every task.
- Layers: a route file imports only its own controller and validator (plus middleware and config); controllers call services; services call models and adapters; SQL lives only in models. No middleware may import a service after Task 3 (the convention check's `APPROVED_BOUNDARY_EDGES` becomes empty).
- `/api/v1` compatibility: existing product and event image paths and JSON field names stay; responses only gain fields. Member routes change from `:userId` to `:memberId` (design 7.3).
- Text is Thai and English column pairs. English falls back to Thai in public reads.
- Canonical seed: one CREATE and one INSERT file per table, parents before dependents; development fixtures in `sql/seed/dev/insert/`; one upgrade file `sql/upgrades/2026-12-17-community-profiles.sql`.
- Image rules: metadata rows are the source of truth; files under `UPLOAD_DIR` (production `/srv/netzero`, development `./files`); generated names `<prefix>_<uuid>.<ext>`; never overwrite an existing file (create exclusively).
- Settings: `IMAGE_RATE_LIMIT_MAX` (default `2000`), `COMMUNITY_IMAGE_UPLOADS_ENABLED` (falls back to `IMAGE_METADATA_UPLOADS_ENABLED`), `IMAGE_RETIREMENT_ENABLED` (default `false`; `PRODUCT_IMAGE_RETIREMENT_ENABLED` overrides it for products). Add each to `config/env.js`, both `.env.*.example` files and both Compose files.
- Limits: 12 uploads a minute per account across resources; 10 files per request; 60 gallery images per community; types JPEG, PNG, GIF, WebP.
- Production constraints from the user: never remove or replace an existing file under `/srv/netzero` (only create new ones), and never replace or remove existing production rows (only insert).
- Commit by path on branch `community-profiles`; merge to `main` only after R1–R2 pass.

## Review Focus

- Two editors save the same profile: the second save carries a stale `version` and gets `409` with nothing written (Task 7 test `rejects a stale profile version`).
- A gallery upload of 10 files where the seventh is not an image: the request fails `400`, no rows are written and no file from that request remains (Task 2 parity case `one bad file rejects the whole batch`, run for community galleries in Task 8).
- A member is hidden or unlinked and deactivated: the public image route returns `404` at once, and the public detail omits them (Task 9 tests `hidden member photo is not public`, `inactive linked member is not public`).
- A video is given as `https://youtu.be/<id>`, `watch?v=<id>&t=1`, `/shorts/<id>` or `/embed/<id>`: each stores the same 11-character key; any other host is `400` (Task 7 test `normalizes YouTube URLs`).
- The import is run twice, or against production that already has some rows: the second run inserts nothing and never updates or deletes a row or file (Task 10 test `second run changes nothing`).

---

## File map

| File | Responsibility |
| --- | --- |
| `netzero-server/sql/seed/create/28-image_retirements.sql` (renamed from `28-product_image_retirements.sql`), `29-community_images.sql` (new), `31-community_members.sql` (moved from `29-`), `32-community_profiles.sql`, `33-community_timeline_items.sql`, `34-community_videos.sql`, `35-community_links.sql` and matching `insert/` files | Canonical schema |
| `netzero-server/sql/upgrades/2026-12-17-community-profiles.sql` | Live upgrade, preserving existing rows |
| `netzero-server/src/adapters/imageFileStore.js` | Upload root, prepare, exclusive commit, discard, retired-file removal |
| `netzero-server/src/adapters/{productImageStorage,eventImageStorage,communityImageStorage}.js` | Per-resource path rules and legacy lookups |
| `netzero-server/src/middleware/imageUpload.js` | `createImageUpload` parser |
| `netzero-server/src/middleware/imageResponse.js` | `sendImage`, `imageOptions` |
| `netzero-server/src/middleware/{rateLimiter,apiAdmission}.js` | `imageUploadQuota`, `imageLimiter`, admission routing |
| `netzero-server/src/controllers/imageSerializer.js` | `imageUrl` |
| `netzero-server/src/models/ImageRetirement.js`, `src/services/ImageRetirementService.js`, `scripts/cleanupImages.js` | Generic retirement (replace the product-only files) |
| `netzero-server/src/models/{CommunityProfile,CommunityImage,CommunityTimelineItem,CommunityVideo,CommunityLink}.js`, `CommunityMember.js` (changed) | Community SQL |
| `netzero-server/src/services/CommunityProfileService.js`, `CommunityService.js` (changed), `GlocalCommunityService.js` | Profile editing, members, public catalog |
| `netzero-server/src/controllers/{CommunityProfileController,GlocalCommunityController}.js`, `CommunityController.js`, `communitySerializer.js` (changed) | HTTP mapping and serialization |
| `netzero-server/src/validators/{communityProfileValidator,glocalCommunityValidator}.js`, `communityValidator.js` (changed) | Request schemas |
| `netzero-server/src/routes/{communityProfileRoutes,glocalCommunityRoutes}.js`, `communityRoutes.js` (changed) | Routes |
| `netzero-server/scripts/importGlocalCommunities.js` | One-time import |

---

### Task 1: Schema, upgrade and readiness

**Files:**
- Create/rename the community canonical files in the file map (`29-community_images.sql`, `31-community_members.sql` moved from `29-`, `32-`…`35-`, with matching `insert/` files); Modify: `sql/seed/README.md`, `sql/seed/dev/insert/06-community_members.sql`, `src/config/pipelineReadiness.js`, `sql/seed/create/02-events.sql` (status enum `('active','inactive','cancelled','completed')`, C16)
- Modify (keep the suite green after the `community_members` change): `src/models/CommunityMember.js`, `src/validators/communityValidator.js`, `src/controllers/CommunityController.js`, `src/controllers/communitySerializer.js` — remove every `photo_url`/`photoUrl` use (the serializer emits `photoUrl: null` until Task 6) and keep member SQL working with the new `id` primary key
- Modify: `tests/communities/dev-fixtures.test.cjs` and `tests/communities/mysql.test.cjs` stop reading `../glocal-project/…/communities.json` and `products.json` (the Glocal plan deletes them); put the expected values in a small snapshot under `tests/communities/fixtures/`
- Create: `sql/upgrades/2026-12-17-community-profiles.sql` (community part; Task 4 appends the retirement part), `sql/upgrades/2026-12-17-events-production-drift.sql` (C16; production only, idempotent on a canonical database)
- Test: `tests/communities/profiles-schema.test.cjs` (new), `tests/communities/dev-fixtures.test.cjs` (update)
- Not in this task: the retirement table (`28-image_retirements.sql`, its upgrade section and readiness) belongs to Task 4.

**Interfaces:**
- Produces: the community tables exactly as design sections 5.1–5.4; readiness checks for them.

- [ ] **Step 1: Write the failing schema test** in `tests/communities/profiles-schema.test.cjs` (isolated MySQL via `tests/support/isolatedMysql.cjs`):
  - `canonical files create every community table`: `SHOW TABLES` includes `community_profiles`, `community_images`, `community_timeline_items`, `community_videos`, `community_links`.
  - `a head needs an account`: inserting `(community_id 1, user_id NULL, role 'head', display_name_th 'x')` fails with `ER_CHECK_CONSTRAINT_VIOLATED`.
  - `a profile-only member needs a name`: `(1, NULL, 'member')` with both names NULL fails the same way; with `display_name_en 'A'` succeeds.
  - `an image from another community is refused`: a `person` image of community 2 set as `photo_image_id` of a community 1 member fails with `ER_NO_REFERENCED_ROW_2`.
  - `an image in use cannot be deleted`: deleting a referenced image fails with `ER_ROW_IS_REFERENCED_2`.
  - `one cover per community`: a second `cover` row fails `ER_DUP_ENTRY`; a gallery row without `display_position` fails the CHECK.
  - `upgrade matches canonical`: build a database with the 2026-12-16 `community_members` DDL (inline in the test) plus one member row, apply the upgrade file, and compare `information_schema` columns, indexes, foreign keys and CHECKs of every changed table with a database built from the canonical files; the member row keeps its `community_id`, `user_id` and role and gains an `id`.
  - `events drift upgrade matches canonical and keeps rows`: create `events` and `products` with production's drifted DDL from the 2026-12-16 merge record (inline: `status enum('active','inactive','cancelled')`, `DATE` dates, no timestamp defaults, `utf8mb3`), insert an `inactive` event with Thai text, apply the drift upgrade, and assert the columns, charset and collation equal the canonical tables, the event row is byte-for-byte unchanged apart from the date type (status still `inactive`), and a second apply is a no-op.
- [ ] **Step 2: Run** `NETZERO_TEST_MYSQLD=$(which mysqld) node --test tests/communities/profiles-schema.test.cjs`. Expected: FAIL (tables missing).
- [ ] **Step 3: Write the canonical files and the upgrade.** The upgrade preflights (`SELECT COUNT(*)` of affected tables, printed), creates the new tables and rebuilds `community_members` in place (new `id` primary key first, then the column, key, foreign key and CHECK changes; `photo_url` is dropped). Update `pipelineReadiness.js` to select one new column from each new table and `community_members.photo_image_id`. In `dev/insert/06-community_members.sql`, keep only head 1003 of `hmong-nan-khun-sathan` (the 8 member profiles now come from the import, Task 10). Update the seed README table count (36), the file list and the dev-fixture table.
- [ ] **Step 4: Run** the schema test, `node --test tests/communities/*.test.cjs` and `npm test --prefix netzero-server -- --runInBand`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Add community profile tables and the events drift upgrade" -- <files>`.

### Task 2: Shared image file store and upload parser

**Files:**
- Create: `src/adapters/imageFileStore.js`, `src/adapters/imageFileStore.test.js`
- Modify: `src/adapters/productImageStorage.js` (delegate to the store, keep exports and legacy `findImage`/`listImages`), `src/adapters/eventImageStorage.js` (use the store's `resolveStoragePath`/`getUploadRoot`), `src/middleware/imageUpload.js`, existing upload tests

**Interfaces:**
- Produces:
  - `imageFileStore.getUploadRoot(): string`, `resolveStoragePath(relativePath): string`
  - `prepareImage(file): Promise<{ validatedPath, format: { extension, mimetype }, size, width, height, fileModifiedMs }>` (Sharp validation and re-encode; error `code: 'INVALID_IMAGE'`)
  - `commitImage({ file, directory, prefix }): Promise<{ storagePath, mimetype, size, width, height, fileModifiedMs }>`: `directory` is relative to the root; the final file is created by hard link (`fs.link`, which fails with `EEXIST`), never replacing an existing path; `file.path` must be on the upload root's filesystem (callers other than Multer copy into `getStagingRoot()` first)
  - `discardStoredImage(relativePath)`, `discardUploads(files)`
  - `registerRetiredPattern(resource, test: (parts, resourceId) => boolean)`, `discardRetiredImage({ resource, resourceId, relativePath }): Promise<boolean>`
  - `createImageUpload({ field, maxCount, handler })` in `middleware/imageUpload.js`, staging into `<root>/staging/` with the existing metering, limits, type filter and the process-wide two-upload bound

- [ ] **Step 1: Write failing tests** in `imageFileStore.test.js`: `commits under the given directory with a generated name`, `never replaces an existing file` (pre-create the target name via a stubbed UUID: commit rejects with `EEXIST` and the existing bytes are unchanged), `rejects a non-image as INVALID_IMAGE`, `strips EXIF` (a JPEG with GPS EXIF commits without EXIF), `resolveStoragePath refuses ../`, `discardRetiredImage only removes registered generated names`. In the upload middleware tests, add `one bad file rejects the whole batch` (two valid files and one text file with an image MIME type: `400`, staging directory empty afterwards) and change expected messages to `Upload exceeds the request size limit` and `Image uploads are temporarily busy`.
- [ ] **Step 2: Run** `npm test --prefix netzero-server -- --runInBand src/adapters src/middleware`. Expected: FAIL.
- [ ] **Step 3: Implement** the store and `createImageUpload`; make `productImageStorage.commitUpload` call `commitImage` with its existing directories and prefixes; switch `productRoutes.js` to `createImageUpload` (keep the existing admission and quota middleware until Task 3); remove `createProductUpload`. Keep `productImageStorage.discardRetiredImage({ productId, relativePath })` as a wrapper over the store until Task 4.
- [ ] **Step 4: Run** the full server suite and `node --test tests/architecture/*.test.cjs`. Expected: PASS, product image tests unchanged.
- [ ] **Step 5: Commit.**

### Task 3: Admission, quota, image budget and versioned URLs

**Files:**
- Delete: `src/middleware/productUploadAdmission.js`
- Modify: `src/controllers/ProductController.js` (add `admitImageUpload`), `src/routes/productRoutes.js`, `src/routes/eventRoutes.js`, `src/middleware/{imageResponse,rateLimiter,apiAdmission}.js`, `src/config/env.js`, `server.js`, `src/controllers/productSerializer.js`, `src/controllers/EventController.js`, `src/controllers/GlocalProductController.js`, `src/models/ProductImage.js` (`findFixedRolesForProducts` also returns `version`), `tests/architecture/checkApiConventions.cjs` (empty `APPROVED_BOUNDARY_EDGES`), env examples, Compose files
- Create: `src/controllers/imageSerializer.js`

**Interfaces:**
- Produces: `imageUrl({ path, version }): string` → `${config.publicApiBase}${path}` plus `?v=${version}` when `version` is a positive integer; `imageOptions(req, res)`; `imageUploadQuota`; `imageLimiter`; `createApiAdmission({ apiLimiter, catalogLimiter, imageLimiter, runtime, base })`; `ProductController.admitImageUpload(req, res, next)`; image route validators accept optional query `v` (positive integer).
- Consumes: Task 2's `createImageUpload`.

- [ ] **Step 1: Write failing tests:**
  - `apiAdmission.test.js`: `image reads use the image budget` for `GET /api/v1/products/3/cover`, `HEAD /api/v1/events/4/poster`, `OPTIONS /api/v1/communities/2/images/9` (image limiter called, general not); `JSON reads keep the general budget` for `GET /api/v1/products/3/images` and `/api/v1/products/3`; `Glocal community reads use the catalog budget` for `/api/v1/glocal/communities` and `/api/v1/glocal/communities/dot-dot-cafe-community`.
  - `ProductController.images.test.js`: `image URLs carry the version` (`cover_url` ends `/products/7/cover?v=3` for a version-3 row); `legacy images have no version`.
  - `productRoutes.test.js`: `upload admission runs before parsing` (switch off: `503`-class error and no staged file), `upload quota is shared` (13th upload in a minute across product routes is `429`).
- [ ] **Step 2: Run** the server suite. Expected: FAIL.
- [ ] **Step 3: Implement.** Product upload routes use `privateNoStore, authenticateToken, imageUploadQuota, validateRequest, asyncHandler(ProductController.admitImageUpload), createImageUpload(...)`. Both image routers use the shared `imageOptions`. Event URLs come from `imageUrl`.
- [ ] **Step 4: Run** the suite, `node tests/architecture/checkApiConventions.cjs` and `--routes`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 4: Generic image retirement

**Files:**
- Rename: `src/models/ProductImageRetirement.js` → `ImageRetirement.js`, `src/services/ProductImageRetirementService.js` → `ImageRetirementService.js`, `scripts/cleanupProductImages.js` → `scripts/cleanupImages.js`, `sql/seed/{create,insert}/28-product_image_retirements.sql` → `28-image_retirements.sql`
- Modify: `src/services/ProductService.js`, `src/config/env.js`, `server.js` (readiness flag), `src/config/pipelineReadiness.js` (`verifyPipelineReadiness({ tx, imageRetirementEnabled })` checks `image_retirements` columns), `sql/upgrades/2026-12-17-community-profiles.sql` (append: create `image_retirements`, copy `product_image_retirements` rows with `resource = 'product'`, drop the old table), `sql/seed/README.md`, `docs/server/DOCKER-AND-DEPLOYMENT-GUIDE.md` (script name)
- Test: extend `tests/communities/profiles-schema.test.cjs`: `image_retirements replaces product_image_retirements` (canonical has the new table and not the old) and `upgrade moves retirement rows` (a 2026-11-17-shaped `product_image_retirements` row is present afterwards with `resource = 'product'`)

**Interfaces:**
- Produces: `ImageRetirement.enqueue({ resource, resourceId, relativePath, deleteAfter }, { tx })`, `isReferenced({ resource, relativePath }, { tx })` (checks `product_images` or `community_images`), `listDue`, `postpone`, `markForReview`, `deleteById`, `acquireCleanupLock`; `ImageRetirementService.cleanup({ limit, dryRun })`; `recordImageRetirement({ resource, resourceId, relativePath }, { tx })` exported from `ImageRetirementService` for the product and community services; `config.imageRetirementEnabled`, `config.productImages.retirementEnabled`.

- [ ] **Step 1: Update tests** (`ProductService.test.js`, the retirement service test, `tests/pipeline/mysql.test.cjs`): retirement rows carry `resource: 'product'`; `community paths are checked against community_images`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the rename and the resource column; register the product and community retired-name patterns with `imageFileStore.registerRetiredPattern`.
- [ ] **Step 4: Run** the suite and `node --test tests/pipeline/mysql.test.cjs`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 5: Community models

**Files:**
- Create: `src/models/{CommunityProfile,CommunityImage,CommunityTimelineItem,CommunityVideo,CommunityLink}.js`
- Modify: `src/models/CommunityMember.js`
- Test: `tests/communities/profiles-models.test.cjs` (new, isolated MySQL)

**Interfaces:**
- Produces (every function takes `{ tx }` and the lock-taking ones require it):
  - `CommunityProfile.findByCommunityId(communityId, { tx, lock })`, `insertDefault(communityId)`, `update({ communityId, expectedVersion, updates, updatedBy })` → `boolean` (false on version mismatch; increments `version`), `setGlocal({ communityId, glocalStatus, isFeatured, glocalOrder, actorId })`, `findPublished({ limit, offset })`, `findPublishedBySlug(slug)`
  - `CommunityImage.insert({ communityId, role, displayPosition, relativePath, mimetype, size, width, height, uploadedBy })` → id; `findById({ communityId, imageId })`; `listForCommunity(communityId)`; `listGallery(communityId)`; `findCover(communityIds[])`; `nextGalleryPosition(communityId)`; `countGallery(communityId)`; `reorderGallery({ communityId, imageIds })`; `updateAlt`; `deleteById`
  - `CommunityTimelineItem`, `CommunityVideo`, `CommunityLink`: `list(communityId, { publicOnly })`, `insert`, `update`, `deleteById`, `reorder({ communityId, ids })`, `findById`
  - `CommunityMember`: rows carry `memberId`; `findMemberById({ communityId, memberId }, { tx, lock })`, `insertAccount({ communityId, userId, role, addedBy })`, `insertProfile({ communityId, profile, addedBy })`, `updateById`, `deleteById`, `linkAccount({ memberId, userId, linkedBy })`, `unlinkAccount(memberId)`, `listMembers` (LEFT JOIN users, includes profile-only rows), `listPublicMembers({ communityIds })` (shown rows whose account is absent or active, ordered by `display_order, id`), `findPublicPhoto({ communityId, imageId })`. `findRole`, `listHeadCommunityIds`, `lockActiveHeads` keep matching only rows with an active account.
- [ ] **Step 1: Write failing tests:** `profile-only rows have no role` (`findRole` for any user returns null for a profile-only row), `public members skip hidden and inactive`, `update rejects a stale version`, `reorder keeps positions dense`, `cover lookup is batched` (one query for several communities).
- [ ] **Step 2: Run** `node --test tests/communities/profiles-models.test.cjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the models (SQL only, no policy).
- [ ] **Step 4: Run** the new and existing community MySQL tests. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 6: Members API keyed by member id

**Files:**
- Modify: `src/services/CommunityService.js`, `src/controllers/CommunityController.js`, `src/controllers/communitySerializer.js`, `src/validators/communityValidator.js`, `src/routes/communityRoutes.js`, `src/routes/communityRoutes.test.js`, `src/services/CommunityService.test.js`, `tests/communities/mysql.test.cjs`, `tests/architecture/routeInventory.txt`
- Create: `src/adapters/communityImageStorage.js` (path `communities/<communityId>/<role>/`, prefix `<role>`; registers its retired pattern)

**Interfaces:**
- Produces: service functions `listMembers({ actor, communityId })`, `addMember({ actor, communityId, data })` (data is `{ email, role }` or `{ profile }`), `updateMember({ actor, communityId, memberId, updates, hasMemberAgreed })`, `removeMember({ actor, communityId, memberId })`, `linkMemberAccount({ actor, communityId, memberId, email })`, `unlinkMemberAccount({ actor, communityId, memberId })`, `authorizeMemberPhotoUpload({ actor, communityId, memberId })`, `uploadMemberPhoto({ actor, communityId, memberId, file })`, `removeMemberPhoto(...)`, `getMemberPhotoForEditor(...)` → `{ filePath, mimetype, version }`. Serialized managed member: `{ memberId, userId, hasAccount, firstName, lastName, email?, displayName, title, occupation, expertise, cuAlumni, cuDetails, photo: { url, version } | null, role, isLeader, showOnGlocal, displayOrder, joinedAt, linkedAt, glocalConsent }`. `PATCH` body adds `isLeader`, `occupation {th,en}`, `cuAlumni`, `cuDetails` (design 5.3 shape) and drops `photoUrl`.
- Routes (design 7.3): `/:communityId/members/:memberId`, `/account`, `/photo` (GET preview with `privateNoStore`; PUT through the shared upload chain with `CommunityController.admitMemberPhotoUpload`, field `photo`, `maxCount` 1; DELETE). Linking uses `communityMemberQuota`.
- [ ] **Step 1: Write failing tests** (route tests with the mocked service, plus `tests/communities/mysql.test.cjs` for rules):
  - `adds a profile-only member` (no email → row with `userId null`, `role 'member'`); `refuses a profile-only head` (`400`).
  - `links an account without acceptance` and records `linkedBy`/`linkedAt`; `refuses linking an account already in the community` (`409`); `refuses linking a linked row` (`409`); `unknown email is 404 without revealing anything else`.
  - C17: `an admin unlink keeps the profile and its display`; `an admin unlink without a display name is 409`; `a self-unlink hides the profile and clears consent`; `a self-unlink of a nameless row deletes it`; `a head must be demoted before unlinking` (`409`); `only an admin or the linked member may unlink` (`403` for a head).
  - `a profile-only row grants no rights`: an account later created with the same name cannot manage products of that community.
  - Authorization matrix for every member route: head of X, head of Y, plain member, admin, signed out; archived community refuses heads with `409`.
  - `member photo upload replaces and retires the old photo`; `hidden member photo is served by the signed-in preview` (`200`, `Cache-Control: no-store`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** within the existing lock order (community `FOR SHARE`, active heads, then the target row `FOR UPDATE`).
- [ ] **Step 4: Run** the suite, the community MySQL tests and the convention check with `--routes` (update the inventory). Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 7: Profile, timeline, videos and links

**Files:**
- Create: `src/services/CommunityProfileService.js`, `src/controllers/CommunityProfileController.js`, `src/validators/communityProfileValidator.js`, `src/routes/communityProfileRoutes.js` and their tests; Modify: `server.js` (mount `communityProfileRoutes` at `/communities` before `communityRoutes`), `routeInventory.txt`

**Interfaces:**
- Produces: `getProfileForEditor({ actor, communityId })` → `{ community, profile, images, timeline, videos, links }` (non-public links included); `updateProfile({ actor, communityId, version, updates })`; `updateGlocalSettings({ actor, communityId, glocalStatus, isFeatured, glocalOrder })` (admin; publishing requires tagline (either language), story and a cover, else `409` "A published page needs a tagline, a story and a cover"); `createTimelineItem`, `updateTimelineItem`, `deleteTimelineItem`, `reorderTimeline({ actor, communityId, ids })`; the same four for videos and links; `parseYoutubeKey(input): string | null` in `src/utils/youtube.js`.
- Rights: `assertCanEditProfile({ actor, communityId }, { tx })` — admin, or an active head; heads get `409` on an archived community; every write locks the community `FOR SHARE` and the profile `FOR UPDATE`.
- [ ] **Step 1: Write failing tests:** `rejects a stale profile version` (`409`, row unchanged); `normalizes YouTube URLs` (the four forms in Review Focus give one key; `https://vimeo.com/1` is `400`); `reorder must list every item exactly once` (`409` otherwise); `links: web kinds require https, phone and email default private`; `publishing needs tagline, story and cover`; `only admins change Glocal settings` (`403` for a head); the authorization matrix for every route.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** A missing profile row is created on first edit (`insertDefault`).
- [ ] **Step 4: Run** the suite and the convention check with `--routes`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 8: Community images

**Files:**
- Modify: `CommunityProfileService.js`, `CommunityProfileController.js`, `communityProfileValidator.js`, `communityProfileRoutes.js`, tests, `src/config/env.js` (`config.communityImages.uploadsEnabled`)

**Interfaces:**
- Produces: `authorizeCommunityImageUpload({ actor, communityId })` (switch, existence, rights; gallery count before parsing); `uploadCover`, `uploadGalleryImages` (≤ 10 per request, ≤ 60 total, else `409`), `reorderGallery`, `updateImageAlt`, `deleteGalleryImage`, `uploadTimelineImage`, `removeTimelineImage`, `uploadVideoThumbnail`, `removeVideoThumbnail`; `getPublicImage({ communityId, imageId })` → `{ filePath, mimetype, version }` following design 6.2 visibility; controller functions `admitImageUpload`, `sendPublicImage`. Upload fields: `cover`, `images`, `image`, `thumbnail`. Replacements and deletions call `recordImageRetirement({ resource: 'community', ... })` in the same transaction; a failed write discards the committed file.
- [ ] **Step 1: Write failing tests:** the shared parity table from Task 2 run for cover, gallery and member photo (wrong type, oversized, pixel limit, interrupted, failure after commit, unknown commit outcome keeps the file, quota, switch off, retirement on replace and delete, new `v` after replace, `OPTIONS` headers, `404` JSON `no-store`, range request); `gallery stops at 60`; `deleting an image in use is refused` (`409`, use the owner route); `archived community images are not public` (`404`); `draft community images are public`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the suite. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 9: Public Glocal community catalog

**Files:**
- Create: `src/services/GlocalCommunityService.js`, `src/controllers/GlocalCommunityController.js`, `src/validators/glocalCommunityValidator.js`, `src/routes/glocalCommunityRoutes.js` and tests; Modify: `server.js` (mount at `/glocal/communities` before `/glocal`), `routeInventory.txt`, `src/controllers/communitySerializer.js` (`serializePublicMember` uses `photo` URLs)

**Interfaces:**
- Produces the JSON of design 7.1 exactly: list items `{ id, slug, name, type, region, province, tagline, cover, isFeatured }`; detail adds `story, storyDetails, schedule, establishedYear, registrationOpen, gallery[{ url, width, height, alt }], leaders[], members[], timeline[{ period, title, description, image }], videos[{ provider, key, title, thumbnail }], links[{ kind, value, label }]`. `leaders` are the shown rows with `is_leader` (any number, in `display_order`); `members` are the shown rows without it, so nobody appears twice. Every image field (`cover`, gallery items, leader and member `photo`, timeline `image`, video `thumbnail`) is `{ url, width, height, alt }` or `null`, where `url` is a versioned `imageUrl` and `alt` is `{ th, en }` or `null`. Bilingual values are `{ th, en }` with English falling back to Thai. Both send `Cache-Control: public, max-age=60` via `setPublicCatalogCache`.
- [ ] **Step 1: Write failing tests:** `lists only published active communities in order`; `detail 404 for draft, archived, unknown`; `hidden member photo is not public` and `inactive linked member is not public` (absent from detail; image route `404`); `non-public links are omitted`; `no account fields` (no `userId`, `email`, `phone` keys anywhere in the payload).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** with batched queries (one per table for the detail; one cover query for the list).
- [ ] **Step 4: Run** the suite and the convention check. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 10: Import script

**Files:**
- Create: `netzero-server/scripts/importGlocalCommunities.js`, `tests/communities/import.test.cjs`, a fixture folder `tests/communities/fixtures/glocal/` (two communities, three small images)

**Interfaces:**
- Consumes: Tasks 5–8 services; it acts as the admin account given by `--actor <userId>`.
- Files: the store hard-links, so the script copies each source image into `getStagingRoot()` before `prepareImage`/`commitImage` (a source outside the upload root's filesystem would fail with `EXDEV`).
- CLI: `node scripts/importGlocalCommunities.js --glocal <checkout path> --actor <adminId> [--dry-run] [--replace] [--product-map prod-001=12,...]`.
- Behavior (design 10, C9, C12, C13): per slug in `communities.json` that exists in `communities` — skip when a profile exists unless `--replace`; profile text; cover and gallery in JSON order, each reference its own row and file; the leader as a shown profile-only member with `is_leader` and empty consent fields; members as hidden profile-only rows; people are matched by `display_name_th` or `display_name_en` within the community (a match is skipped, or updated with `--replace`); timeline; videos; `link` as a public `learn_more` link; each `contact` value that passes the link validator as a non-public link (`phone2` as `phone`), others skipped and reported; publish the community when C15's minimum is met. `--product-map`: for each mapped product with no `product_images` rows, import Glocal's product images as cover then gallery (never when any row exists). Prints a summary of inserted rows and files and the lists of missing source files and skipped contact values. Without `--replace` it only inserts.
- [ ] **Step 1: Write failing tests:** `dry run reports counts and writes nothing`; `imports profiles, images, members and links`; `leaders are shown without consent and members are hidden`; `invalid contact values are skipped and reported`; `an image used twice gets two rows`; `second run changes nothing` (row counts and the file tree identical); `--replace updates matched members but never deletes`; `missing source images are listed, not fatal`; `product images are added only to products without images`.
- [ ] **Step 2: Run** `node --test tests/communities/import.test.cjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 11: Architecture, deployment and seed documents

**Files:**
- Modify: `docs/GENERAL_ARCHITECTURE.md` (product and event images section becomes "Images": shared pipeline, controller admission, versioned URLs, image budget, visibility), `docs/server/DOCKER-AND-DEPLOYMENT-GUIDE.md` (new settings, `cleanupImages.js`, the import procedure, community image storage), `.env.development.example`, `.env.production.example`, `docs/server/implementation-plans/2026-12-16-communities-and-glocal-products-design.md` ("replaced by" notes on P6, O4, section 9)
- Create: `docs/server/architecture-logs/rule-updates/2026-12-17-shared-image-pipeline.md`
- Never on this branch: `docs/server/implementation-plans/2026-11-12-courses-api.md` and `docs/server/implementation-plans/CURRENT.md` carry the user's uncommitted edits in the main checkout; the controller updates them there after the merge.

- [ ] **Step 1:** Write the documents.
- [ ] **Step 2:** Run `bash scripts/jenkins-ci.sh` in the worktree. Expected: exit 0.
- [ ] **Step 3: Commit.**

---

## Rollout

### R1: Development database and import

- [ ] Back up `netzero_dev` with the MySQL 8.4.5 client (`docker run --rm mysql:8.4.5 mysqldump …`), apply `sql/upgrades/2026-12-17-community-profiles.sql` (and the drift upgrade, which must be a no-op there), set `NETZERO_PUBLIC_API_BASE_URL=https://glocal.localhost:3022/netzero-api` in the ignored `.env.development` (C7), restart the development API on the branch code, and confirm `/health` and readiness.
- [ ] Extract Glocal revision `55f7d39`'s `src/lib/catalog/data`, `public/images/communities` and `public/images/products` into a scratch folder (`git archive`), then run `node scripts/importGlocalCommunities.js --glocal <that folder> --actor 1001 --dry-run`, then without `--dry-run`, then with `--replace` once to attach photos to the existing development members. Files land in `netzero-server/files/communities/` (the container's `/app/files`).
- [ ] Check: both Glocal routes return the nine published communities; every image URL in the detail payloads returns `200` with the right type; a hidden member's photo is `404` publicly; `GET /api/v1/products/<id>/cover?v=<n>` still returns the product image.

### R2: Development end to end

- [ ] With the Glocal branch (its plan) running against development NetZero: every community page, the showroom and product pages render with NetZero images only (no `/glocal/images/communities` or `/glocal/images/products` request in the network log), and the NetZero client's community management tabs edit and upload successfully as a head and as an admin.

### R3: Merge

- [ ] Run `bash scripts/jenkins-ci.sh` (NetZero) and Glocal's `npm test`, `npm run typecheck`, `npm run build`, `npm run check:deployment`. All green, then fast-forward `main` in both repositories, push, rebuild the development stacks from `main`, and remove the worktrees. From this merge until R6, Glocal `main` is not released to production (urgent Glocal fixes ship from the current production lineage).

### R4: Production schema and release

- [ ] Connect the VPN. Run the readiness checks read-only against production. Back up the production database with the MySQL 8.4.5 client through an SSH tunnel.
- [ ] Rehearse both upgrades on a disposable MySQL 8.4.5 restore of that backup, then apply them through the tunnel: the events drift upgrade first (C16; no row changes), then the community profiles upgrade (production `community_members` has no rows; `product_image_retirements` rows move). Confirm row counts of every pre-existing table are unchanged.
- [ ] Read the host nginx body limit for `/netzero-api/` (read-only) and record it beside `MAX_FILE_SIZE` (C18).
- [ ] Release NetZero `main` with the Jenkins forced command `deploy-all` (backend and frontend), with `COMMUNITY_IMAGE_UPLOADS_ENABLED=false` until R5. Check `/health`, public product and event images, and the `netzero-prod` `check` action.

### R5: Production import

- [ ] The Glocal source files are gone from Glocal `main` after R3: take them from Glocal revision `55f7d39` (`git -C glocal-project archive 55f7d39 src/lib/catalog/data public/images/communities public/images/products`), verify them against that revision's `tests/deployment/fixtures/glocal-source-manifest.json` SHA-256 values, and stream the archive to a new staging folder on the host (`tar` over SSH; never into an existing folder). Point `--glocal` at the extracted folder.
- [ ] Run the import inside the API container with `--dry-run`, then for real, with `--product-map` from the 2026-12-16 legacy mapping. Without `--replace` it only inserts rows and creates new files; existing files and rows are untouched. Confirm the counts, then turn `COMMUNITY_IMAGE_UPLOADS_ENABLED` on and restart the API.
- [ ] Check both Glocal routes and every image URL in production.

### R6: Glocal release and records

- [ ] Release Glocal `main` (its plan's rollout) with `GLOCAL_CATALOG_NETZERO_BASE_URL` and the production legacy mapping.
- [ ] Record outcomes in `docs/server/architecture-logs/code-changes/2026-12-17-community-profiles.md` (canonical, linked from the client and Glocal indexes) and update both `CURRENT.md` indexes.
