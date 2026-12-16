# Communities server implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the NetZero server side of the communities design (rollout steps 1 and 2), load Glocal's dummy catalog into the development database, and rehearse step 4 there.

**Architecture:** Routes compose middleware and one same-stem controller. Controllers call one same-stem service. Services decide rights through `CommunityAccessService` and own transactions and orchestration; models own SQL and row mapping. Community rights come only from `community_members` rows of active accounts, read on the caller's transaction connection. The public Glocal catalog is its own resource with a public cache header and its own rate budget.

**Tech Stack:** Node.js 24, Express 4, Joi 17, mysql2 3, MySQL 8.4.5 (development) and 8.0.43 (isolated tests), Jest 29 with supertest, `node:test`.

**Spec:** [Communities design](2026-12-16-communities-and-glocal-products-design.md). Read sections 2 (P1–P21, O1–O6), 5 (data model), 6 (rights) and 7 (API, files and routes) first. This plan does not repeat their reasons.

## Global Constraints

- Work on branch `communities` in the main `netzero-project/` checkout. Commit after each task. Do not merge to `main`, push, or touch production.
- Follow the [NetZero architecture](../../GENERAL_ARCHITECTURE.md) sections 2–8. The design was audited against general-architecture `cb12176…`; NetZero adopts `277e2a31…`; both carry the same layer rules.
- CommonJS function modules; no `class`. Pass one named input object, then a separate context: `{ tx, lock }` for models, the request execution context for services. `actor` is `req.user`; its id is `actor.userId ?? actor.id`. Admin means `actor.role === 'admin'`.
- Convention check: files in `services/`, `controllers/` and `models/` are PascalCase (serializers excepted). A route file imports only the controller and validator with its own stem, and a controller calls only the service with its own stem.
- Format every touched JavaScript file with Prettier (`tests/architecture/prettier.json`). If a touched file has a `format` entry in `tests/architecture/legacyDeviations.json`, remove that entry.
- Errors: `applicationError(code, message)`; `VALIDATION` 400, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409. Responses: `sendSuccess(res, { message, data, statusCode, ...metadata })`; lists add `count`. Private routes start with `privateNoStore`. Validation: `validateRequest({ params, query, body })` with Joi; unknown keys are dropped.
- Pagination: `limit` 1–100 (`config.pagination.maxPageSize`), `offset` ≥ 0, bound as `String(limit)` and `String(offset)`.
- Existing product and event responses only gain snake_case `community_id` and `community: { id, slug, name_th, name_en } | null`. New endpoints are camelCase.
- New SQL columns are snake_case. A model function that locks (`FOR SHARE`, `FOR UPDATE`) requires `{ tx }` and throws without it.
- Only active accounts (`users.isActive = 1`) count as heads or members or appear in public member lists (O5).
- Slugs: `^[a-z0-9]+(-[a-z0-9]+)*$`, at most 80 characters, not all digits, not `my`.
- Glocal categories: `vegetable`, `fruit`, `herb`, `textile`, `food-beverage`, `event`.
- Member photos (O4): `^images/[a-z0-9][a-z0-9/_.-]*\.(jpe?g|png|webp)$` with no `..`, or `null`.
- The development API on port 3021 runs this checkout's `netzero-server/` under nodemon, so saved code goes live in development at once. Its database is `netzero_dev`. Never print secrets.

## Commands

Run from `netzero-project/`.

| Name | Command |
| --- | --- |
| unit | `npm test --prefix netzero-server -- --runInBand` (append test paths to narrow) |
| mysql | `NETZERO_TEST_MYSQLD=/opt/homebrew/bin/mysqld node --test tests/pipeline/mysql.test.cjs tests/communities/mysql.test.cjs` |
| conventions | `node tests/architecture/checkApiConventions.cjs` |
| routes | `node tests/architecture/checkApiConventions.cjs --routes > tests/architecture/routeInventory.txt` |
| format | `tests/architecture/node_modules/.bin/prettier --config tests/architecture/prettier.json --write FILES` |
| devsql | `docker exec -i shared-identity-dev-db-mysql-1 sh -c 'MYSQL_PWD="$(cat /run/secrets/mysql-root)" mysql --protocol=socket -uroot netzero_dev' < FILE` |
| devdump | `docker exec shared-identity-dev-db-mysql-1 sh -c 'MYSQL_PWD="$(cat /run/secrets/mysql-root)" mysqldump --protocol=socket -uroot --single-transaction --routines netzero_dev' > ../local-dev/backups/NAME.sql` |

## Review Focus

1. A head demoted while their write waits: the write must fail with `403`, not commit. Task 3 test "a demotion committed mid-write stops the write".
2. Two heads demoting each other at the same time: one request succeeds, the other gets `409`, and one head remains. Task 7 test "two heads demoting each other concurrently leave one head".
3. An upload by someone who cannot manage the product: `403`, and no file stays in the upload folder. Task 3 test "a head of another community gets 403 and no file".
4. Private data in the public catalog: owner fields, unpublished listings, archived communities or inactive members. Task 9 tests "no owner fields" and "never appear".
5. Buyer contact details shown to an event manager for another community's product (O1). Task 6 test "event reservations hide buyer details".

---

### Task 0: Branch, shared MySQL test fixture and baseline

**Files:**
- Create: `tests/support/isolatedMysql.cjs`
- Modify: `tests/pipeline/mysql.test.cjs`

**Interfaces:**
- Produces:
  - `startDatabase(t, scratch) -> Promise<Pool>`: isolated `mysqld` from `NETZERO_TEST_MYSQLD`, database `netzero_fixture`, root over a socket; stops it and deletes `scratch` in `t.after`.
  - `applyCanonicalSchema(pool) -> Promise<void>`: every `netzero-server/sql/seed/create/*.sql` in file order.
  - `bindFixturePool(pool) -> void`: points the main API's `config/database` (`pool`, `withTransaction`, `withDatabaseRead`) at the fixture.
  - `createHttpFixture(t, scratch, { actors, mounts }) -> request(route, { method, actor, body, rawBody, headers })`. `actors` is `{ [key]: { userId, role } }`, each signed into one access token for client `netzero-public`. `mounts` is `[[mountPath, routerStem]]` under `/api/v1/`. `request` returns the `fetch` Response.

- [ ] **Step 1:** `git switch -c communities`, then commit the design, this plan and both plan indexes: `git add docs/server/implementation-plans docs/client/implementation-plans && git commit -m "Add communities design and server implementation plan"`.
- [ ] **Step 2:** Run unit, conventions and `NETZERO_TEST_MYSQLD=/opt/homebrew/bin/mysqld node --test tests/pipeline/mysql.test.cjs`. Expected: all pass. Note the pass counts for Task 11.
- [ ] **Step 3:** Move `startDatabase`, the schema part of `seed`, `bindFixturePool` and `createHttpFixture` into `tests/support/isolatedMysql.cjs` with the interfaces above. The pipeline test keeps its own row inserts, calls `createHttpFixture` with actors `seller` (1), `user` (2) and `admin` (3) and its three mounts, and renames its request option `role:` to `actor:`.
- [ ] **Step 4:** Rerun the pipeline MySQL test. Expected: the same pass count as step 2.
- [ ] **Step 5:** Commit "Share the isolated MySQL test fixture".

### Task 1: Schema, presets, readiness and the development upgrade

**Files:**
- Create: `netzero-server/sql/seed/create/00-communities.sql`, `create/29-community_members.sql`, `create/30-product_glocal_listings.sql`, `insert/00-communities.sql`, `insert/29-community_members.sql`, `insert/30-product_glocal_listings.sql`, `netzero-server/sql/upgrades/2026-12-16-communities.sql`, `tests/communities/mysql.test.cjs`
- Modify: `netzero-server/sql/seed/create/02-events.sql`, `create/03-products.sql`, `netzero-server/src/config/pipelineReadiness.js`, `netzero-server/sql/seed/README.md`

**Interfaces:**
- Produces the tables and columns of design section 5, with:
  - `communities`: `UNIQUE KEY uq_communities_slug (slug)` and `CONSTRAINT chk_communities_slug CHECK (REGEXP_LIKE(slug, '^[a-z0-9]+(-[a-z0-9]+)*$', 'c') AND NOT REGEXP_LIKE(slug, '^[0-9]+$') AND slug <> 'my')`.
  - `community_members`: primary key `(community_id, user_id)`, `KEY idx_community_members_user (user_id)`, `KEY idx_community_members_role (community_id, role)`; foreign keys `fk_community_members_community` (RESTRICT), `fk_community_members_user` (CASCADE), `fk_community_members_consent_by` and `fk_community_members_added_by` (SET NULL).
  - `products.community_id` and `events.community_id`: `int DEFAULT NULL`, keys `idx_products_community_id` and `idx_events_community_id`, foreign keys `fk_products_community` and `fk_events_community` (RESTRICT).
  - `product_glocal_listings`: foreign key `fk_product_glocal_listings_product` (CASCADE).
  - `insert/00-communities.sql`: Glocal's 9 communities with ids 1–9 in the order of `glocal-project/src/lib/catalog/data/communities.json`, using its `slug`, `name.th`, `name.en`, `type`, `region` and `province`, status `active`. INSERT files 29 and 30 are comment-only.
  - `verifyPipelineReadiness` also requires `products.community_id`, `events.community_id`, `communities.slug`, `community_members.added_by` and `product_glocal_listings.price_on_request`.

- [ ] **Step 1: Write failing tests** in `tests/communities/mysql.test.cjs`: one top-level test, skipped without `NETZERO_TEST_MYSQLD`, built on Task 0's fixture.

```js
await t.test('slug check rejects reserved, numeric and malformed slugs', async () => {
  for (const slug of ['my', '123', 'Bad Slug', '-x', 'x-'])
    await assert.rejects(insertCommunity(pool, slug), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
  await insertCommunity(pool, 'hmong-nan-khun-sathan');
});
await t.test('presets load the nine Glocal communities', ...);
// insert/00-communities.sql gives 9 rows whose slugs equal communities.json's, in order
await t.test('readiness requires the community schema', ...);
// passes; after RENAME TABLE product_glocal_listings TO pgl_hidden it rejects
// { code: 'PIPELINE_SCHEMA_NOT_READY' }; rename back in finally
```

- [ ] **Step 2:** Run mysql. Expected: FAIL (tables missing).
- [ ] **Step 3:** Write the CREATE and INSERT files. In the seed README, correct the table count to 31 and list the three new tables and the community presets.
- [ ] **Step 4:** Write `sql/upgrades/2026-12-16-communities.sql`. It starts with a comment: purpose, take a backup first, apply before this plan's server code starts. Then `CREATE TABLE IF NOT EXISTS` for the three tables with the canonical definitions, then `ALTER TABLE products ADD COLUMN community_id int DEFAULT NULL, ADD KEY idx_products_community_id (community_id), ADD CONSTRAINT fk_products_community ...`, and the same for `events`. No data.
- [ ] **Step 5: Prove the upgrade reproduces the canonical schema.** In a scratch directory outside the repository:
  1. Dump the development schema with `devdump`-style `mysqldump --no-data`.
  2. Load it into an isolated `mysqld` and apply the upgrade.
  3. Compare `SHOW CREATE TABLE` for `communities`, `community_members`, `product_glocal_listings`, `products` and `events` with a database built from the canonical CREATE files.

  Expected: identical apart from `AUTO_INCREMENT` counters.
- [ ] **Step 6: Back up and upgrade the development database:** `mkdir -p ../local-dev/backups`, `devdump` to `netzero_dev-2026-12-16-pre-communities.sql`, then `devsql netzero-server/sql/upgrades/2026-12-16-communities.sql` and `devsql netzero-server/sql/seed/insert/00-communities.sql`. Expected: the backup ends with `-- Dump completed`, and `SELECT COUNT(*) FROM communities` returns 9.
- [ ] **Step 7:** Only now save the readiness change in `pipelineReadiness.js`. Nodemon restarts the development API. Run mysql (PASS), unit and conventions. `curl -s localhost:3021/health` must report success.
- [ ] **Step 8:** Commit "Add community schema, presets and upgrade".

### Task 2: Community models and the access service

**Files:**
- Create: `netzero-server/src/models/Community.js`, `src/models/CommunityMember.js`, `src/services/CommunityAccessService.js`, `src/services/CommunityAccessService.test.js`
- Modify: `tests/communities/mysql.test.cjs`

**Interfaces:**
- Produces:
  - `Community.findById(communityId, { tx } = {}) -> Community | null`, `Community.findBySlug(slug, { tx } = {})`, and `Community.lockForShare(communityId, { tx })` (`FOR SHARE`). `Community` is `{ communityId, slug, nameTh, nameEn, type, region, province, status, createdAt, updatedAt }`.
  - `CommunityMember.findRole({ communityId, userId }, { tx, lock } = {}) -> 'head' | 'member' | null`, for active accounts only. `lock: 'share'` adds `FOR SHARE`.
  - `CommunityMember.listHeadCommunityIds({ userId }, { tx, lock } = {}) -> number[]`.
  - `CommunityMember.managedProductCondition({ alias, userId }) -> { clause, values }`, where `clause` is `(alias.user_id = ? OR alias.community_id IN (SELECT cm.community_id FROM community_members cm JOIN users u ON u.id = cm.user_id AND u.isActive = 1 WHERE cm.user_id = ? AND cm.role = 'head'))`. `alias` must match `/^[a-z]+$/`.
  - `CommunityMember.managedEventCondition({ alias, userId })`: the same, using `alias.organizer_user_id`.
  - `CommunityAccessService` functions. Each takes the context `{ tx, lock }` as its second argument:
    - `getCommunityRole({ actor, communityId })` returns `'head' | 'member' | null`.
    - `listHeadCommunityIds({ actor })` returns `Set<number>`.
    - `isProductManager({ actor, product, headCommunityIds })` is pure and returns a boolean: admin, creator, or head of `product.communityId`.
    - `canManageProduct({ actor, product })` resolves to that boolean. `assertCanManageProduct` throws `FORBIDDEN` "Product not found or access denied".
    - `isProductCreatorOrHead({ actor, product })` (O2) ignores the admin role.
    - `canManageEvent({ actor, event })` allows admin, `event.organizerId`, or a head of `event.communityId`. `assertCanManageEvent` throws `FORBIDDEN` "User does not have permission to access this event".
    - `assertCanUseCommunity({ actor, communityId, requiredRole }, { tx }) -> Community`:
      - Locks the community for share.
      - Throws `NOT_FOUND` "Community not found" or `CONFLICT` "Community is archived".
      - Admins pass. `requiredRole: 'member'` accepts a head or a member; `'head'` accepts only a head.
      - Anyone else gets `FORBIDDEN` "Not allowed in this community".

- [ ] **Step 1: Write failing Jest tests** that mock both models:

```js
describe.each([
  ['admin', { userId: 9, role: 'admin' }, null, true],
  ['creator', { userId: 1, role: 'user' }, null, true],
  ['head of the product community', { userId: 4, role: 'user' }, 'head', true],
  ['member of it', { userId: 6, role: 'user' }, 'member', false],
  ['outsider', { userId: 2, role: 'user' }, null, false]
])('canManageProduct for %s', ...); // product { ownerId: 1, communityId: 10 }
// The same matrix for canManageEvent with { organizerId: 1, communityId: 10 }.
test('canManageProduct passes { tx, lock } to findRole', ...);
test('a product without a community never asks for a role', ...);
test('isProductCreatorOrHead is false for an admin who is neither', ...);
test('assertCanUseCommunity: unknown 404, archived 409, member allowed for member, member 403 for head, admin allowed', ...);
```

- [ ] **Step 2:** Run `unit src/services/CommunityAccessService.test.js`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement the models and the service.
- [ ] **Step 4:** Add mysql subtests: "findRole ignores an inactive head"; "findRole with lock 'share' and no tx throws"; "managedProductCondition selects created and head-community products only". Run unit and mysql. Expected: PASS.
- [ ] **Step 5:** Run format and conventions, then commit "Add community models and access service".

### Task 3: Products: community field, rights, uploads and "my products"

**Files:**
- Create: `netzero-server/src/controllers/productSerializer.js`, `src/models/ProductGlocalListing.js`
- Modify: `src/models/Product.js`, `src/models/ReservationStock.js`, `src/services/ProductService.js`, `src/services/ProductService.test.js`, `src/controllers/ProductController.js`, `src/validators/productValidator.js`, `src/routes/productRoutes.test.js`, `tests/communities/mysql.test.cjs`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - Product domain objects in `Product.js` and `ReservationStock.js` gain `communityId: number | null` and `community: { communityId, slug, nameTh, nameEn } | null`, through `LEFT JOIN communities c ON c.id = p.community_id`.
  - `Product.findAll` filters gain `communityId` and `managedBy` (a user id, through `managedProductCondition`). `insert` writes `community_id`, and `UPDATE_COLUMNS` gains `communityId`.
  - `ProductGlocalListing.unpublishByProductId(productId, { tx }) -> void`.
  - `productSerializer.productImageUrl({ productId, imageKind, imageId }) -> string` (the moved `generateFileUrl`) and `productSerializer.serializeCommunityRef(community) -> { id, slug, name_th, name_en } | null`.
  - Every product response gains `community_id` and `community`. Create and update accept `community_id` (positive integer or null), and the list accepts `?community_id=`.
- Rules in ProductService:
  - `lockProductForWrite` and `authorizeProductImageUpload` call `assertCanManageProduct`, passing `{ tx, lock: 'share' }` inside writes. Delete `assertCanEdit`.
  - `createProduct` with a `communityId` calls `assertCanUseCommunity` with `requiredRole: 'member'`.
  - In `updateProduct`, when `updates.communityId` is present and differs from the locked row:
    - a non-null target needs `requiredRole: 'member'`;
    - then `unpublishByProductId` runs in the same transaction.
  - `getMyProducts` filters by `managedBy`.

- [ ] **Step 1: Write failing tests.** In `ProductService.test.js`:
  - "updateProduct checks rights with the transaction and a shared lock": `assertCanManageProduct` is called with `{ tx, lock: 'share' }`.
  - "moving a product into another community checks membership and unpublishes the listing".
  - "an update that keeps the community does not unpublish".
  - "getMyProducts lists products the caller manages": `Product.findAll` receives `managedBy: 7`.
  - "createProduct in a community requires membership".

  In `productRoutes.test.js`: "product responses carry community_id and community", expecting `{ id: 3, slug: 'hmong-nan-khun-sathan', name_th, name_en }`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4: Add mysql subtests.** Actors: 1 creator (seller), 2 outsider, 3 admin, 4 head of community 1, 5 head of community 2, 6 member of community 1, 7 inactive head of community 1. Product 10 is in community 1 and owned by 1.
  - "heads edit their community products and nobody else does": `PUT /products/10` gives 4 → 200, 5 → 403, 6 → 403, 7 → 403.
  - "a head of another community gets 403 and no file": cover upload as 4 → 200; as 5 → 403, and `products/cover/10` holds only head 4's file.
  - "/products/my includes head-community products": for 4 it contains 10; for 2 it is empty.
  - "only members put products into a community": `POST` with `community_id: 1` gives 6 → 201 and 2 → 403. An archived community gives 409.
  - "moving a product unpublishes its listing": seed a published listing for 10. Moving to community 2 gives 4 → 403 and 3 → 200. Afterwards `is_published = 0` and stock is unchanged.
  - "a demotion committed mid-write stops the write":
    1. A second connection opens a transaction and runs `UPDATE community_members SET role = 'member' WHERE user_id = 4`.
    2. Start `PUT /products/10` as 4.
    3. Commit the second connection.
    4. The PUT returns 403 and the title is unchanged.
- [ ] **Step 5:** Run unit, mysql and conventions. Expected: PASS, and the development API restarts healthy. Commit "Give community heads rights over their community products".

### Task 4: Events: community field, lock-first writes, "my events" and participants

**Files:**
- Modify: `netzero-server/src/models/Event.js`, `src/services/EventService.js`, `src/services/EventService.test.js`, `src/controllers/EventController.js`, `src/routes/eventRoutes.js`, `src/routes/eventRoutes.test.js`, `src/validators/eventValidator.js`, `src/services/UserEventService.js`, `src/services/UserEventService.test.js`, `src/config/env.js`, `.env.development.example`, `.env.production.example`, `docker-compose.dev.yml`, `docker-compose.prod.yml`, `tests/architecture/routeInventory.txt`, `tests/communities/mysql.test.cjs`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - The event domain object gains `communityId` and `community`, as products do. Responses gain `community_id` and `community`, and create and update accept `community_id`.
  - Three functions replace the three `...Owned` functions, and their mocks in `EventService.test.js`:
    - `Event.updateById({ eventId, expected: { organizerId, communityId }, updates }, { tx }) -> boolean`
    - `Event.cancelById({ eventId, expected }, { tx }) -> boolean`
    - `Event.deleteById({ eventId, expected }, { tx }) -> boolean`

    Each matches `id = ? AND organizer_user_id <=> ? AND community_id <=> ?`; cancel also matches `status <> 'cancelled'`.
  - `Event.findManaged({ userId, limit, offset }, { tx } = {}) -> Event[]`: newest first, through `managedEventCondition`.
  - `config.events.communityRequired` is `process.env.EVENT_COMMUNITY_REQUIRED === 'true'`. Add `EVENT_COMMUNITY_REQUIRED=false` to both env examples, and `EVENT_COMMUNITY_REQUIRED: ${EVENT_COMMUNITY_REQUIRED:-false}` to both Compose files' main API service.
  - `EventService.getMyEvents({ actor, page }) -> Event[]`, served at `GET /api/v1/events/my` (`privateNoStore`, `authenticateToken`, `eventPageQuery`), declared before `/:id`. `EventController.getMyEvents` returns `{ data, count }`.
- Rules:
  - `createEvent` without a community while the setting is on throws `VALIDATION` "community_id is required". With a community it calls `assertCanUseCommunity` with `requiredRole: 'head'`.
  - Update, cancel and delete run in this order:
    1. `Event.lockById`, then `requireEvent`.
    2. `assertCanManageEvent` with `{ tx, lock: 'share' }`.
    3. A changed, non-null `communityId` also needs `requiredRole: 'head'` in the target.
    4. Write through the model with `expected` taken from the locked row.
  - `UserEventService.getEventUsers` loads the event (`NOT_FOUND` "Event not found") and calls `assertCanManageEvent`.

- [ ] **Step 1: Write failing tests:**
  - `EventService.test.js`:
    - "update locks the event before checking rights and writes with the checked owner and community"
    - "cancel and delete use the same lock-first check"
    - "moving an event to another community needs a head of the target"
    - "event creation requires a community when the setting is on"
  - `eventRoutes.test.js`: "GET /events/my is private and lists the caller's events" (status 200, `Cache-Control: no-store`, service called with the actor).
  - `UserEventService.test.js`: "participants are visible to heads of the event community".
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4: Add mysql subtests:**
  - "heads manage their community events": `PUT`, cancel and `DELETE` as the head → 200; as another head → 403; as the organizer → 200.
  - "/events/my lists community events for a head".
  - "heads see participants of community events".
- [ ] **Step 5:** Regenerate the route inventory, run unit, mysql and conventions, then commit "Give community heads rights over their community events".

### Task 5: Event products

**Files:**
- Modify: `netzero-server/src/services/EventProductService.js`, `src/services/EventProductService.test.js`, `tests/communities/mysql.test.cjs`

**Interfaces:**
- Consumes: Tasks 2–4. The product comes from `ReservationStock.findProductById`, now with `communityId`; the event comes from `Event.findById`.
- Rules:
  - The product side uses `canManageProduct`; the event side uses `canManageEvent`. Both use `{ tx, lock: 'share' }`.
  - This replaces `doesOwnProduct`, `canChangeProduct` and every `Event.hasOrganizer` call in this service. Error messages stay the same.

- [ ] **Step 1: Write failing tests:**
  - "a head adds a community product to another community's event as pending"
  - "a head of the event community confirms it"
  - "a head of an unrelated community cannot remove it"
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Add the mysql subtest "cross-community event product flow": head 4 adds product 10 to an event of community 2 → `pending`; head 5 confirms → `confirmed`.
- [ ] **Step 5:** Run unit, mysql and conventions, then commit "Use community rights for event products".

### Task 6: Reservations

**Files:**
- Modify: `netzero-server/src/models/ProductReservation.js`, `src/services/ReservationService.js`, `src/services/ReservationService.test.js`, `src/controllers/ProductReservationController.js`, `src/routes/reservationRoutes.js`, `src/routes/reservationRoutes.test.js`, `src/validators/reservationValidator.js`, `tests/architecture/legacyDeviations.json`, `tests/architecture/routeInventory.txt`, `tests/communities/mysql.test.cjs`

**Interfaces:**
- Consumes: Tasks 2 and 4.
- Produces:
  - A reservation's `product` gains `communityId` (`p.community_id AS product_community_id`).
  - `ProductReservation.findAll` filters gain `eventId` and `managedBy`. `visibleToActorId` becomes "the customer, or a managed product".
  - `getOwnerStats(ownerId)` becomes `getManagedStats({ userId }, { tx })`, with the same output.
  - `ReservationService.getEventReservations({ actor, eventId, status }) -> Reservation[]`, served at `GET /api/v1/reservations/event/:eventId` (query `statusFilter`), declared before `/:id`. `ProductReservationController.getEventReservations` returns `{ data, count }` through `serializeReservation`.
- Rules:
  - Every seller-side check uses `canManageProduct`, with `{ tx, lock: 'share' }` inside transactions. This covers `canAccessReservation` and `assertOwnerOrAdmin`; rename the latter to `assertSellerSide`.
  - `createReservation` rejects `isProductCreatorOrHead` with `VALIDATION` "Cannot reserve your own product" (O2). Admins keep today's behavior.
  - `getMyProductReservations` uses `managedBy`, and `getReservationStats` uses `getManagedStats`.
  - `getEventReservations`:
    - unknown event → `NOT_FOUND`, then `assertCanManageEvent`;
    - call `listHeadCommunityIds` once;
    - for each reservation whose product fails `isProductManager`, set `customer`, `owner`, `shippingAddress`, `note`, `userNote`, `sellerNote`, `pickupDate` and `reservedUnitPrice` to `null` (O1).
  - Format `ProductReservation.js` and `reservationRoutes.js`, and remove their `format` entries from `legacyDeviations.json`. Their `resource-stem` entries stay.

- [ ] **Step 1: Write failing unit tests:**
  - "a head confirms a reservation of a community product"
  - "a head of another community cannot see it"
  - "a head cannot reserve a community product"
  - "an admin can still reserve"
  - "event reservations hide buyer details for products the viewer does not manage"
  - "my-products and stats include community products"

  Route test: "GET /reservations/event/:eventId".
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Add mysql subtests mirroring the first five unit tests against real rows.
- [ ] **Step 5:** Regenerate the route inventory, run unit, mysql and conventions, then commit "Treat product managers as the seller side of reservations".

### Task 7: Communities and members API

**Files:**
- Create: `netzero-server/src/services/CommunityService.js`, `src/services/CommunityService.test.js`, `src/controllers/CommunityController.js`, `src/validators/communityValidator.js`, `src/routes/communityRoutes.js`, `src/routes/communityRoutes.test.js`
- Modify: `src/models/Community.js`, `src/models/CommunityMember.js`, `src/middleware/rateLimiter.js`, `src/middleware/cacheControl.js`, `netzero-server/server.js`, `tests/architecture/routeInventory.txt`, `tests/communities/mysql.test.cjs`

**Interfaces:**
- Consumes: Task 2; `User.findByEmail`.
- Produces:
  - `Community` model functions:
    - `findAll({ status, limit, offset }, { tx })`
    - `insert(community, { tx }) -> communityId`
    - `updateById({ communityId, updates }, { tx }) -> boolean`, accepting only `nameTh`, `nameEn`, `type`, `region`, `province` and `status`. The slug never changes.
  - `CommunityMember` model functions:
    - `listForUser({ userId }, { tx })` returns `[{ community, role }]`.
    - `listMembers({ communityId }, { tx })` returns members with `firstName`, `lastName`, `email`, `isActive` and the profile fields.
    - `listPublicMembers({ communityIds }, { tx })` returns active members with `show_on_glocal = 1`, ordered by `display_order`, then `user_id`.
    - `findMember({ communityId, userId }, { tx, lock })`
    - `insert({ communityId, userId, role, addedBy }, { tx })`
    - `updateByKey({ communityId, userId, updates }, { tx }) -> boolean`, accepting `role`, `showOnGlocal`, `glocalConsentBy`, `glocalConsentAt`, `displayNameTh`, `displayNameEn`, `titleTh`, `titleEn`, `expertise`, `photoUrl` and `displayOrder`.
    - `deleteByKey({ communityId, userId }, { tx }) -> boolean`
    - `lockActiveHeads({ communityId }, { tx }) -> number[]` (`FOR UPDATE`)
  - `cacheControl.setPublicCatalogCache(res)` sets `Cache-Control: public, max-age=60`.
  - `rateLimiter.communityMemberQuota` uses `express-rate-limit` at 20 per hour per user id, with `draft-7` headers and the same message shape as `productUploadQuota`.
  - Routes under `/api/v1/communities`, mounted in `server.js` after `products`. Controller and service operations share these names:

| Route | Middleware | Operation |
| --- | --- | --- |
| `GET /` | `communityPageQuery` | `listCommunities`: active communities with public members, `{ data, count }`, public cache |
| `GET /my` | `privateNoStore`, auth | `listMyCommunities` |
| `POST /` | `privateNoStore`, auth, `authorizeRoles('admin')`, `createCommunityBody` | `createCommunity` (201) |
| `PATCH /:communityId` | `privateNoStore`, auth, `authorizeRoles('admin')`, `updateCommunityBody` | `updateCommunity` |
| `GET /:communityId/members` | `privateNoStore`, auth | `listMembers` |
| `POST /:communityId/members` | `privateNoStore`, auth, `communityMemberQuota`, `addMemberBody` | `addMember` (201) |
| `PATCH /:communityId/members/:userId` | `privateNoStore`, auth, `updateMemberBody` | `updateMember` |
| `DELETE /:communityId/members/:userId` | `privateNoStore`, auth | `removeMember` |
| `GET /:slug` | `communitySlugParams` | `getCommunityBySlug`: public cache |

- JSON:
  - Community: `{ id, slug, name: { th, en }, type, region, province, status, members }`.
  - Public member: `{ displayName: { th, en }, title: { th, en }, expertise, photoUrl, role }`. `displayName` falls back to `firstName lastName`.
  - Managed member: the public fields plus `userId, firstName, lastName, showOnGlocal, displayOrder, joinedAt, glocalConsent: { confirmedBy, confirmedAt } | null`. Admins also get `email`.
- Rules:
  - Listing, adding, updating and removing members needs a head of X or an admin. The exceptions are a member acting on themselves: a `PATCH` of exactly `{ showOnGlocal: false }`, or `DELETE`.
  - Archived communities refuse new members (`CONFLICT`).
  - An unknown or inactive email gets `NOT_FOUND` "Account not found"; a duplicate gets `CONFLICT` "Already a member".
  - `showOnGlocal: true` without `memberAgreed: true` gets `VALIDATION`. With it, record who confirmed the consent and the current time.
  - Last head: inside the transaction, call `lockActiveHeads`. A non-admin change that would leave no active head gets `CONFLICT` "A community must keep at least one head".
- Validators:
  - `communityIdParams`, `memberParams`, `communitySlugParams` (the slug rule) and `communityPageQuery`.
  - `createCommunityBody`: `slug`, `nameTh` and `nameEn` required; `type` is `community` or `group`; `region` is one of the design's values; `province` at most 100 characters.
  - `updateCommunityBody`: at least one field; also accepts `status` (`active` or `archived`).
  - `addMemberBody`: `email` and `role` (`head` or `member`).
  - `updateMemberBody`, with at least one field:
    - `displayName` and `title`: `{ th, en }`, at most 255 characters each.
    - `expertise`: at most 10 items of `{ th, en }`, at most 255 characters each.
    - `photoUrl` (O4); `showOnGlocal`; `memberAgreed`; `displayOrder` of at least 0.

- [ ] **Step 1: Write failing tests:**
  - Service:
    - "self may only hide themselves"
    - "showing a member requires agreement and records consent"
    - "the last head cannot be demoted or leave"
    - "an admin may remove the last head"
    - "archived communities refuse members"
    - "heads never see email"
  - Routes:
    - "the public list sets the public cache header"
    - "/my is no-store"
    - "POST is admin only"
    - "a photoUrl outside images/ is rejected"
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4: Add mysql subtests:**
  - "two heads demoting each other concurrently leave one head": two parallel `PATCH` requests return one 200 and one 409, and exactly one head remains.
  - "inactive members disappear from the public list".
  - "add by email: unknown 404, duplicate 409".
- [ ] **Step 5:** Regenerate the route inventory, run unit, mysql and conventions, then commit "Add communities and members API".

### Task 8: Glocal listing

**Files:**
- Modify: `netzero-server/src/models/ProductGlocalListing.js`, `src/services/ProductService.js`, `src/services/ProductService.test.js`, `src/controllers/ProductController.js`, `src/validators/productValidator.js`, `src/routes/productRoutes.js`, `src/routes/productRoutes.test.js`, `tests/architecture/routeInventory.txt`, `tests/communities/mysql.test.cjs`

**Interfaces:**
- Consumes: Tasks 2 and 3.
- Produces:
  - `ProductGlocalListing.findByProductId(productId, { tx }) -> Listing | null`.
  - `ProductGlocalListing.upsert({ productId, listing }, { tx }) -> void`, using `INSERT ... ON DUPLICATE KEY UPDATE`.
  - `Listing` is `{ productId, isPublished, isPinned, titleEn, descriptionEn, glocalCategory, unit, isPriceOnRequest, priceNoteTh, priceNoteEn, materialsTh, materialsEn, certifications, createdAt, updatedAt }`.
  - `ProductService.getProductGlocalListing({ actor, productId }) -> Listing | null`.
  - `ProductService.saveProductGlocalListing({ actor, productId, listing }) -> Listing`: product write work, starting with `Product.lockById`.
  - Rights: an admin, or a head of `product.communityId`. Anyone else gets `FORBIDDEN` "Only a head of the product's community or an admin can edit its Glocal listing".
  - `GET` and `PUT /api/v1/products/:id/glocal-listing`: `privateNoStore`, auth, `productIdParams`, and on `PUT` also `glocalListingBody`.
    - JSON: `{ productId, isPublished, isPinned, titleEn, descriptionEn, category, unit, priceOnRequest, priceNote: { th, en }, materials: { th, en }, certifications }`.
    - `GET` returns `data: null` when there is no listing.
  - `glocalListingBody`:
    - `category` is required and must be a Glocal category.
    - `isPublished`, `isPinned` and `priceOnRequest` are booleans.
    - Text limits: `titleEn` at most 255, `descriptionEn` at most 5000, `unit` at most 100.
    - `priceNote` and `materials` are `{ th, en }` (at most 255 and 5000).
    - `certifications`: at most 20 strings of at most 100 characters.

- [ ] **Step 1: Write failing tests:**
  - "a head publishes a community product listing"
  - "the creator alone cannot"
  - "only an admin edits a listing without a community"
  - a route test of the JSON shape
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Add a mysql subtest covering the three rights cases.
- [ ] **Step 5:** Regenerate the route inventory, run unit, mysql and conventions, then commit "Add the Glocal listing editor API".

### Task 9: Public Glocal catalog and its rate budget

**Files:**
- Create: `netzero-server/src/services/GlocalProductService.js`, `src/services/GlocalProductService.test.js`, `src/controllers/GlocalProductController.js`, `src/validators/glocalProductValidator.js`, `src/routes/glocalProductRoutes.js`, `src/routes/glocalProductRoutes.test.js`, `src/middleware/apiAdmission.test.js`
- Modify: `src/models/ProductGlocalListing.js`, `src/middleware/apiAdmission.js`, `src/middleware/rateLimiter.js`, `src/config/env.js`, `netzero-server/server.js`, `.env.development.example`, `.env.production.example`, `docker-compose.dev.yml`, `docker-compose.prod.yml`, `tests/architecture/routeInventory.txt`, `tests/communities/mysql.test.cjs`

**Interfaces:**
- Consumes: Tasks 3, 7 (`setPublicCatalogCache`) and 8.
- Produces:
  - `ProductGlocalListing.findPublished({ communitySlug, glocalCategory, isFeatured, limit, offset }, { tx }) -> CatalogRow[]` and `findPublishedById(productId, { tx }) -> CatalogRow | null`.
    - `CatalogRow` is `{ product, listing, community }`.
    - Only rows with `is_published = 1` whose `community_id IS NULL` or whose community is `active`.
    - Ordered by `is_pinned DESC, p.created_at DESC, p.id DESC`.
  - `GlocalProductService.listCatalogProducts({ filters }, context) -> CatalogRow[]` (each with `images`).
  - `GlocalProductService.getCatalogProduct({ productId }, context) -> CatalogRow`, or `NOT_FOUND` "Product not found".
  - Pure `orderCatalogImages(imageRows) -> imageRows`: the cover (or the thumbnail when there is no cover), then gallery images by `displayPosition`, then `imageNumber`. All images come from one `ProductImage.findForProducts(productIds, { tx })` call.
  - Routes under `/api/v1/glocal/products`, mounted in `server.js` before `/glocal`:
    - `GET /` with `catalogQuery` (`communitySlug`, `category`, `featured`, `limit`, `offset`);
    - `GET /:id` with `catalogProductParams`.

    The controller calls `setPublicCatalogCache` and returns the JSON of design section 7, with image URLs from `productImageUrl`.
  - Rate budget:
    - `config.rateLimit.catalogMax` comes from `CATALOG_RATE_LIMIT_MAX_REQUESTS` (default 600 per `RATE_LIMIT_WINDOW_MS`) and feeds `rateLimiter.catalogLimiter`.
    - Add it to the env examples, and to both Compose files as `${CATALOG_RATE_LIMIT_MAX_REQUESTS:-600}`.
  - `createApiAdmission({ apiLimiter, catalogLimiter, runtime, base })`:
    - `GET` and `HEAD` on these paths use `catalogLimiter`: `base/glocal/products`, `base/glocal/products/<id>`, `base/communities` and `base/communities/<slug>` (not `my`).
    - Everything else behaves as before.

- [ ] **Step 1: Write failing tests:**
  - Service: "orderCatalogImages puts the cover first and skips the thumbnail when a cover exists".
  - Routes:
    - "catalog JSON has numeric prices, Thai fallback for English and no owner fields". Assert `typeof data.price.amount === 'number'`, and that none of `user_id`, `owner`, `email`, `address`, `coordinate` is a key of `data`.
    - "price on request: amount null, note set, reservable false"
    - "unpublished id is 404"
    - "responses carry public, max-age=60"
  - Admission: "catalog reads use the catalog budget; /communities/my and writes do not".
  - mysql: "archived communities, unpublished listings and inactive members never appear".
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests again. Expected: PASS.
- [ ] **Step 5:** Regenerate the route inventory, run conventions, then commit "Add the public Glocal catalog with its own rate budget".

### Task 10: Glocal's dummy catalog in the development database

**Files:**
- Create: `netzero-server/sql/seed/dev/insert/00-communities.sql`, `dev/insert/06-community_members.sql`, `dev/insert/07-product_glocal_listings.sql`
- Modify: `dev/insert/01-users.sql`, `dev/insert/03-products.sql`, `dev/insert/04-product_images.sql`, `scripts/init-dev-database.sh`, `netzero-server/sql/seed/README.md`, `tests/communities/mysql.test.cjs`

**Data rules.** Generate the rows once with a throwaway script outside the repository, reading `glocal-project/src/lib/catalog/data/*.json`, and commit only the SQL.

- **IDs:** products 9001–9012 in `products.json` order; member accounts 9101–9108 in `communities.json` member order; `product_images` ids from 9001. Every row uses `INSERT IGNORE`.
- **Placeholder communities** (`dev/insert/00-communities.sql`): `hmong-nan-pang-kae`, `mani-phruk-thung-chang`, `mahachai-witthayakom-school`, `chiangmai-bioveggie` and `index-creative-village`. For each, `name_th` and `name_en` are the slug in title case plus " (dev placeholder)", type is `community`, and region and province are `NULL`.
- **Member accounts:**
  - email `glocal-member-<id>@example.invalid`;
  - password `!`, which can never sign in;
  - `firstName` is `name.en` and `lastName` is `-`;
  - role `user`, `isActive` 1, `emailVerified` 0.
- **Products:**
  - Title and description use the Thai text. Price is `price.amount`, or `0.00` when there is none.
  - `category` is the Glocal category and `type` is `market`.
  - Stock and unassigned stock are 10 when `available` is true.
  - `isRecommend` comes from `featured`. The owner is 1001 (dev admin).
  - `community_id` is `(SELECT id FROM communities WHERE slug = '<communityId>')`.
  - `next_gallery_image_number` is the gallery count plus 1.
- **Images:**
  - Image 1 becomes the cover at `products/cover/<id>/cover_<id>.<ext>`, and also the thumbnail at `products/thumbnail/<id>/thumbnail_<id>.<ext>`.
  - Images 2 and later become gallery images at `products/images/<id>/image_<n>.<ext>`, with `n` counting from 1 and `display_position = n`.
  - The MIME type comes from the file extension; `size_bytes` and `file_modified_ms` come from the source file.
  - Copy each file from `glocal-project/public/<path>` to `netzero-server/files/<relative_path>`. That folder is git-ignored.
- **Members:**
  - role `member`, `show_on_glocal` 1;
  - consent confirmed by 1001 at `2026-12-16 00:00:00`, `added_by` 1001;
  - display name and title from `name` and `role`; `expertise` as JSON; `photo_url` from the JSON `photo`;
  - `display_order` is the member's position in its community.
  - Also add 1003 as `head` of `hmong-nan-khun-sathan`, with `show_on_glocal` 0.
- **Listings:** all published.
  - `is_pinned` comes from `isPinned`; also fill `title_en`, `description_en`, `glocal_category` and `unit`.
  - `price_on_request` is set when `price.amount` is null, with its note.
  - Materials as text; certifications as JSON.
- **Dev start-up script:** `init-dev-database.sh` also applies `dev/insert/06-community_members.sql`, after the users fixture.
- **README:** describe the new files, the ID ranges and the image copy.

- [ ] **Step 1: Write the failing mysql subtest** "development fixtures replay on the canonical schema":
  1. Apply the canonical CREATE and INSERT files, then every `dev/insert/*.sql` in order.
  2. Expect 12 products with ids 9001–9012, 12 published listings and 8 shown members.
  3. With the catalog router mounted, `GET /glocal/products?limit=100` returns 12 items, and no item repeats an image URL.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Generate the files and copy the images.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5: Load the data into development.** Take a fresh `devdump` named `netzero_dev-2026-12-16-pre-glocal-fixtures.sql`, then `devsql` each of these in order: `dev/insert/00-communities.sql`, `01-users.sql`, `03-products.sql`, `04-product_images.sql`, `06-community_members.sql`, `07-product_glocal_listings.sql`. Expected:
  - `curl -s 'localhost:3021/api/v1/glocal/products?limit=100'` lists 12 products, and every image URL returns 200 with an image content type.
  - `curl -s localhost:3021/api/v1/communities` lists 14 communities, three of them with members.
- [ ] **Step 6: Rehearse rollout step 4.**
  1. Sign in once as `dev-community-head@example.com` (`POST localhost:3021/api/v1/auth/login`, password from the seed README) and keep both tokens.
  2. `devsql` the statement `UPDATE users SET role = 'seller' WHERE id = 1003 AND role = 'community_head';`.
  3. The old access token still passes `GET /auth/verify`.
  4. `POST /auth/refresh` returns a pair whose `user.role` is `seller`.
- [ ] **Step 7:** Commit "Load Glocal's dummy catalog as development data".

### Task 11: Development check, records and review

**Files:**
- Create: `docs/server/architecture-logs/code-changes/2026-12-16-communities-server-dev.md`
- Modify: `docs/server/architecture-logs/CURRENT.md`, `docs/client/architecture-logs/CURRENT.md`, the design's status line

- [ ] **Step 1: Run every check:** unit, conventions, `node --test tests/architecture/*.test.cjs`, mysql, and `find netzero-server/src -name '*.js' -exec node --check {} +`. Expected: all pass.
- [ ] **Step 2: Smoke-test development with real sign-in.** Sign in at most twice more: `dev-admin@example.com` and `dev-user@example.com`. The development sign-in limit is 5 per 15 minutes per IP, and Task 10 used one. Use the head's refreshed tokens from Task 10. Expected:
  - The head gets 200 for `PUT /products/9004`, 403 for `PUT /products/9005`, and 200 for a small PNG cover upload to 9004.
  - The head's `GET /communities/my` shows them as head of `hmong-nan-khun-sathan`, and `GET /products/my` returns 9004 and 9010.
  - The user's `GET /products/my` is empty, and the user's `POST /communities/1/members` gets 403.
  - The admin's `POST /events` with the head's community returns 201, and the head's `GET /events/my` lists it.
  - `GET /glocal/products` carries `Cache-Control: public, max-age=60`.
  - The NetZero client at `http://localhost:3020` still lists products and opens the seller dashboard for the dev admin.
- [ ] **Step 3: Whole-branch review.** A fresh reviewer on the most capable model reviews the branch. Brief them with the design, this plan, general-architecture `cb12176…` and the Review Focus. Fix confirmed findings with a test each.
- [ ] **Step 4: Write the record.** The code-changes record covers:
  - what changed;
  - test counts before and after;
  - the development backups, the applied files and the step 4 rehearsal;
  - what is not verified: production, the NetZero client changes and the Glocal changes.

  Link it from both architecture-log indexes, set the design status to "server built and tested in development", and commit "Record the communities server development result".
- [ ] **Step 5:** Ask the user which durable rules to add to the guides now that the feature is tested, for example P20's Glocal fetch rule. NetZero's instructions require this question.
