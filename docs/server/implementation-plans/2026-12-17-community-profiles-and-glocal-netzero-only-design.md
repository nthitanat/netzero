# Community profiles, NetZero-hosted images and a NetZero-only Glocal catalog: design

**Date** 2026-12-17 Asia/Bangkok
**Status** Approved for implementation by the user on 2026-12-17 (U10, U11). The user decided U1–U11. C1–C18 are this design's calls; a builder check on 2026-12-17 revised C7, C9, C12 and C13 and added C16–C18. Implemented and released to production on 2026-12-17 (NetZero `4b15dae`, Glocal `ec36420`). [Result](../architecture-logs/code-changes/2026-12-17-community-profiles.md).
**Owner** The NetZero server owns this cross-stack design. The NetZero client and Glocal client plans link here. It builds on the [communities design](2026-12-16-communities-and-glocal-products-design.md) and replaces that design's P6, O4 and the bundled-catalog parts of its section 9 ([section 13](#13-coordination)).
**Rules** general-architecture `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c` and Superpowers 7.0.1 ([NetZero instructions](../../../AGENTS.md)), the [NetZero architecture](../../GENERAL_ARCHITECTURE.md) (product and event images, canonical seeds, `/api/v1` compatibility) and the [Glocal architecture](../../../../glocal-project/docs/GENERAL_ARCHITECTURE.md).

## 1. Why

Glocal's community pages, its showroom and its two event cards are built from JSON and image files in Glocal's repository. NetZero already holds the real products, events, communities and members, but only a community's basics. Changing a community's story or photos still means editing Glocal's code and releasing it.

This change makes NetZero the only source:

- A community page's content (story, leader, timeline, videos, links and photos) lives in NetZero, and heads and admins edit it there.
- Every community image, member photos included, is stored in NetZero's upload root and served by NetZero.
- Glocal reads products and communities only from NetZero. The JSON files, their images and the source switch are removed.
- Every NetZero image route uploads and serves images the same way.

## 2. Decisions

### Decided by the user (2026-12-17)

| ID | Decision |
| --- | --- |
| U1 | Remove Glocal's hardcoded communities, products (showroom) and event items, and the `GLOCAL_CATALOG_SOURCE` option. NetZero is Glocal's only source for them. |
| U2 | Community images, member photos included, are stored in NetZero's upload root and served by NetZero's API. |
| U3 | Glocal shows no events for now; an events page is a later phase. Glocal's two event cards are removed. |
| U4 | Everyone shown on a community page is a `community_members` row, with a flag that allows or blocks public display. A row may be a profile with no NetZero account yet. The API supports updating members and linking an account to an existing row later. |
| U5 | Linking an account to a member needs no acceptance by the account owner, the same as adding a member by email (O3). |
| U6 | Admins and the community's heads edit its profile text, timeline, videos, links and images. Publishing, featured and sidebar order stay admin-only. |
| U7 | Text stays in Thai and English column pairs (`_th`, `_en`). No third language is planned. |
| U8 | The tables in [section 5](#5-data-model). |
| U9 | Uploading and serving images is consistent across every NetZero API route. |
| U10 | Implement, test in development, merge to `main` when development passes, update the production schema and release `main` to production through Jenkins. This replaces P16's staging step for this release. |
| U11 | In production, only create new files under the upload root and only insert rows: never remove or replace an existing file or row. |

### Proposed by this design (review these)

| ID | Proposal | Why |
| --- | --- | --- |
| C1 | One shared image pipeline for products, events and communities: the same upload chain, upload parser, file store, metadata rule, URL builder, response helper, request budget and retirement ([section 6](#6-image-pipeline-for-every-route)). | U9. Today most of these pieces are product-specific or copied. |
| C2 | Image URLs carry the image's version: `…?v=<version>`. | A replaced cover keeps its URL today, so browsers and proxies may show the old picture for up to a day (`IMAGE_CACHE_SECONDS`). |
| C3 | Image `GET`, `HEAD` and `OPTIONS` requests get their own per-IP request budget. | Glocal visitors' browsers load images straight from NetZero. In production the general budget is 100 requests per IP per 15 minutes, one 41-photo gallery nearly uses it, and campus visitors share IPs. |
| C4 | Upload admission runs as a controller function placed before the upload parser in the route, not as middleware that imports a service. The convention check's only exception (`productUploadAdmission.js` → `ProductService.js`) is removed. | Every resource keeps the check before any file is stored, without widening the layer exception. |
| C5 | One `image_retirements` table for products and communities replaces `product_image_retirements`. | Replaced and deleted community images need the same delayed file removal. |
| C6 | Glocal reads communities through new `/api/v1/glocal/communities` routes, a summary list and a per-slug detail, like `/api/v1/glocal/products`. `GET /api/v1/communities` keeps serving NetZero's own client. | NetZero's client lists active communities from `/api/v1/communities`; limiting it to published pages would break its selectors. A detail route keeps the list small as galleries grow. |
| C7 | Glocal accepts an image only when its URL starts with NetZero's public API base, a new Glocal setting `GLOCAL_CATALOG_NETZERO_PUBLIC_BASE_URL` (the browser-facing base; it defaults to `GLOCAL_CATALOG_NETZERO_BASE_URL`). In development both NetZero's `NETZERO_PUBLIC_API_BASE_URL` and this setting are `https://glocal.localhost:3022/netzero-api`, Glocal's development proxy, so pages load images over HTTPS as in production. | Replaces O4's protection: no image from anywhere else reaches a public Glocal page. Glocal's server reads NetZero at an internal address that browsers can't use. |
| C8 | Public image reads follow visibility. A member photo is served only while that member is shown on Glocal, and nothing is served for an archived community. Editors preview member photos through a signed-in route. | Consent (P8) covers the photo file, not only the JSON that links to it. |
| C9 | Stats and announcements are not moved. The leader's fields that Glocal never shows are kept in `cu_details`. The JSON `link` becomes a public `learn_more` link. Every `contact` value that passes the link validator is imported as a non-public link (`phone2` as a second `phone`); handles, page names and placeholders that fail it are skipped and reported. Glocal shows "Learn more" and, below the story, any other public links. | Glocal shows no contact details today, so none become public on switch day; heads choose what to publish. |
| C10 | Event image upload stays out of this release (P17). Event image reads move onto the shared pipeline. | Glocal shows no events (U3). A later event upload is one route on the same chain. |
| C11 | Community images are indexed from the start: reads use metadata rows only, with no legacy file lookup. Uploads have a switch, `COMMUNITY_IMAGE_UPLOADS_ENABLED`, which falls back to `IMAGE_METADATA_UPLOADS_ENABLED` like the product switch. | Same switch shape as products; production turns it on after the import. |
| C12 | Glocal's current content moves through a one-time import script that calls NetZero's services and file store, not raw SQL. The nine current pages are imported as published; communities 10–14 start as drafts. An image used twice in the JSON (a cover or leader photo that is also in the gallery) becomes two rows with their own files. | Imported files get the same validation, re-encoding and metadata as uploads, and Glocal looks the same on switch day. |
| C13 | Imported leaders stay shown, as they are on Glocal today, with the consent fields left empty: their display is carried over, not confirmed by anyone. The 8 JSON members are imported hidden. | Glocal has never displayed the JSON members, and the 2026-12-16 decision is that members appear only after a head or admin records their agreement (P8). Recording an admin's confirmation that nobody gave would be false. |
| C14 | When NetZero has been unreachable for more than an hour, community pages show the unavailable state, as the showroom does. | P20's one-hour limit now applies to story content too, because it comes from NetZero. |
| C15 | Publishing a community page requires a tagline, a story and a cover image. | Keeps half-filled pages off Glocal. |
| C16 | Production's `events` drift (2026-12-16 merge record, finding 1) is fixed additively before the release: `status` gains `completed` and keeps `inactive`; `event_date` and `registration_deadline` become `DATETIME` (a `DATE` becomes midnight of the same day); `created_at` and `updated_at` keep their type and only gain their defaults; `max_participants` defaults to 0 for new rows (metadata only); `products` and `events` convert to `utf8mb4`. No stored value changes, so events 4 and 5 stay `inactive`. The canonical `events` status keeps `inactive` too. Accepted remaining drift in production: `created_at` and `updated_at` stay `DATETIME` (canonical `TIMESTAMP`), `contact_phone` stays `varchar(50)` (canonical `varchar(20)`) and `isRecommended` stays after `updated_at`. The upgrade's test starts from production's real `events` and `products` definitions (schema only, from the 2026-12-16 backup, with that day's upgrades). | The API on `main` needs these columns. U11 rules out rewriting existing rows: a `DATETIME` to `TIMESTAMP` conversion reads every value in the session's time zone, and a narrower column could cut values. Whether events 4 and 5 become `completed` is a later decision. |
| C17 | When a member unlinks their own account, their display is switched off and the consent fields are cleared; a row with no display name is deleted instead (they leave). An admin's unlink keeps the profile and its display, and needs a display name (`409` otherwise). | After unlinking, the person has no rights left to hide themselves, and the `CHECK` needs a name. |
| C18 | Community uploads are turned on in production after the import, with a read-only check of the proxy's request body limit. Product uploads keep their own gate in the Products API plan. | Community images have no legacy files to audit; the shared parser's limits are tested in both resources. |

## 3. Goals, non-goals and anti-goals

**Goals**

- NetZero stores and serves everything a Glocal community page shows, and heads and admins edit it in NetZero's client.
- Glocal has no bundled communities, products or event items, and no way back to them.
- Every image route in NetZero follows one upload and delivery pattern.

**Non-goals**

- Courses and articles stay in Glocal's JSON. The [courses proposal](2026-11-12-courses-api.md) is separate.
- No events on Glocal and no event image upload.
- No third language, object storage or CDN. No change to sign-in, tokens or ASEM.
- No change to the head transfer or the `community_head` removal (steps 4–6 of the 2026-12-16 design).

**Anti-goals** (a failure even if everything else works)

- A public Glocal page shows an image that NetZero did not serve.
- A head edits or uploads to another community's page, or a profile-only member row gains any right.
- A hidden or withdrawn member's photo or details stay reachable from NetZero's public routes, or stay on Glocal for more than an hour.
- Visitors browsing Glocal's galleries use up NetZero's request budget.
- A file is deleted while a committed row still points to it, or, with retirement on, a file nothing points to is kept forever.
- The Glocal release without JSON goes live before NetZero production serves the profiles and images.
- An account's email or phone appears on Glocal.

## 4. Current state (verified 2026-12-17 from code)

**NetZero**

- **Community data.** `communities` holds slug, names, type, region, province and status only. `community_members` requires an account (primary key `community_id, user_id`) and stores a Glocal file path in `photo_url` (O4). Production has the 14 communities and no member rows. The communities code is merged to `main` but not deployed to production.
- **Product images.** The upload route chain is `privateNoStore → authenticateToken → productUploadQuota → validateRequest → productUploadAdmission → createProductUpload → controller` ([routes](../../../netzero-server/src/routes/productRoutes.js)). The quota is 12 uploads a minute per account. The admission middleware imports `ProductService` under the convention check's only approved exception ([check](../../../tests/architecture/checkApiConventions.cjs)). Sharp validates and re-encodes each file ([storage](../../../netzero-server/src/adapters/productImageStorage.js)). Rows in `product_images` are the source of truth once `PRODUCT_IMAGE_METADATA_READS_ENABLED` is on. Production keeps product uploads paused.
- **Event images.** Read-only. Rows in `event_images`, with a legacy `.png` lookup while the global read switch is off ([storage](../../../netzero-server/src/adapters/eventImageStorage.js)).
- **Already shared.** `sendImage` ([image response](../../../netzero-server/src/middleware/imageResponse.js)) sends `public, max-age=IMAGE_CACHE_SECONDS` (one day by default), CORS, `nosniff` and a cross-origin resource policy, and maps file errors to typed errors.
- **Product-specific or copied.** The Multer factory and its messages ([upload](../../../netzero-server/src/middleware/imageUpload.js)), the upload quota, the upload-root and path helpers (three copies), the image `OPTIONS` handlers (two copies), URL builders (the product serializer, and inline in the event controller), the switches (product overrides, global for events) and file retirement (`product_image_retirements`, products only).
- **URLs and budget.** Image URLs are fixed per role (`/products/:id/cover`) with no version. Image requests fall under the general per-IP limiter; only the catalog lists and one community read use the catalog budget ([admission](../../../netzero-server/src/middleware/apiAdmission.js)).

**Glocal**

- `GLOCAL_CATALOG_SOURCE` defaults to `bundled` ([config](../../../../glocal-project/src/lib/catalog/catalogConfig.ts)). Under `netzero`, products and members come from NetZero and community content from `communities.json` ([data service](../../../../glocal-project/src/lib/catalog/dataService.ts)).
- Bundled data: 9 communities with 148 image files (55 MB) under `public/images/communities/`, and 12 products, two of them event cards, with images under `public/images/products/`.
- The mapper accepts any `http(s)` product image URL and only Glocal paths for member photos ([mapping](../../../../glocal-project/src/lib/catalog/netzeroMapping.ts)).
- Courses and articles stay in JSON. `tests/deployment/check-glocal-source.cjs` hashes the public files and catalog data against a manifest.

**How full `communities.json` is** (of 9): tagline, story, story details and cover 9; leader name, role and occupation 9, leader photo 5; gallery 6 (up to 41 photos); timeline 2; members 3 (8 people); videos 0; event date, link and registration flag 1 each. Glocal never shows stats, contact, announcements or the leader's graduation year, faculty, major and advisor.

## 5. Data model

All tables use InnoDB and `utf8mb4_0900_ai_ci`, with `INT` ids except image ids, which are `BIGINT UNSIGNED` like `product_images`. Children of `communities` cascade on delete for completeness; communities are archived, never deleted (P11).

```
users ──────────────────────────────── (optional account; added_by, linked_by, consent_by, uploaded_by…)
communities (unchanged) ─1:1─ community_profiles
   ├─1:n─ community_members ─────────► community_images (photo)
   ├─1:n─ community_timeline_items ──► community_images (image)
   ├─1:n─ community_videos ──────────► community_images (thumbnail)
   ├─1:n─ community_links
   ├─1:n─ community_images
   └─1:n─ products, events (unchanged)
```

### 5.1 `community_profiles` (new)

```sql
community_profiles (
  community_id        INT PK, FK → communities(id) ON DELETE CASCADE,
  tagline_th/en       VARCHAR(255) NULL,
  story_th/en         TEXT NULL,
  story_details_th/en TEXT NULL,
  schedule_th/en      VARCHAR(255) NULL,            -- JSON eventDateTime
  established_year    SMALLINT UNSIGNED NULL,
  registration_open   TINYINT(1) NOT NULL DEFAULT 0, -- JSON needRegister
  glocal_status       ENUM('draft','published') NOT NULL DEFAULT 'draft',
  published_at        TIMESTAMP NULL,
  published_by        INT NULL, FK → users ON DELETE SET NULL,
  is_featured         TINYINT(1) NOT NULL DEFAULT 0,
  glocal_order        INT NOT NULL DEFAULT 0,
  version             INT UNSIGNED NOT NULL DEFAULT 1, -- optimistic concurrency for edits
  updated_by          INT NULL, FK → users ON DELETE SET NULL,
  created_at, updated_at,
  KEY (glocal_status, glocal_order)
)
```

### 5.2 `community_images` (new)

```sql
community_images (
  id               BIGINT UNSIGNED PK AUTO_INCREMENT,
  community_id     INT NOT NULL, FK → communities ON DELETE CASCADE,
  role             ENUM('cover','gallery','timeline','person','video_thumbnail') NOT NULL,
  display_position INT UNSIGNED NULL,                -- gallery only
  relative_path    VARCHAR(1024) NOT NULL,           -- communities/<community_id>/<role>/<role>_<uuid>.<ext>
  mime_type        VARCHAR(100) NOT NULL,
  size_bytes       BIGINT UNSIGNED NOT NULL,
  width, height    INT UNSIGNED NULL,
  alt_th/en        VARCHAR(255) NULL,
  version          BIGINT UNSIGNED NOT NULL DEFAULT 1,
  uploaded_by      INT NULL, FK → users ON DELETE SET NULL,
  created_at, updated_at,
  fixed_role       GENERATED (CASE WHEN role = 'cover' THEN role END) STORED,
  UNIQUE (community_id, fixed_role),                 -- one cover per community
  UNIQUE (community_id, id),                         -- target of the same-community foreign keys
  KEY (community_id, role, display_position),
  CHECK ((role = 'gallery') = (display_position IS NOT NULL))
)
```

### 5.3 `community_members` (changed)

```sql
community_members (
  id                 INT PK AUTO_INCREMENT,                    -- new; replaces PK (community_id, user_id)
  community_id       INT NOT NULL, FK → communities ON DELETE RESTRICT,
  user_id            INT NULL, FK → users ON DELETE RESTRICT,  -- now nullable; RESTRICT (was CASCADE)
  role               ENUM('head','member') NOT NULL DEFAULT 'member',
  is_leader          TINYINT(1) NOT NULL DEFAULT 0,            -- new: Glocal leader card
  show_on_glocal     TINYINT(1) NOT NULL DEFAULT 0,
  glocal_consent_by  INT NULL, FK → users ON DELETE SET NULL,
  glocal_consent_at  TIMESTAMP NULL,
  display_name_th/en VARCHAR(255) NULL,
  title_th/en        VARCHAR(255) NULL,
  occupation_th/en   VARCHAR(255) NULL,                        -- new
  expertise          JSON NULL,
  cu_alumni          TINYINT(1) NULL,                          -- new
  cu_details         JSON NULL,                                -- new: research projects, collaborations,
                                                               --      advisor, faculty, major, graduation year
  photo_image_id     BIGINT UNSIGNED NULL,                     -- new; replaces photo_url
  display_order      INT NOT NULL DEFAULT 0,
  added_by           INT NULL, FK → users ON DELETE SET NULL,
  linked_by          INT NULL, FK → users ON DELETE SET NULL,  -- new
  linked_at          TIMESTAMP NULL,                           -- new
  joined_at, updated_at,
  UNIQUE (community_id, user_id),
  UNIQUE (community_id, id),
  KEY (user_id), KEY (community_id, role),
  KEY (community_id, show_on_glocal, display_order),
  FK (community_id, photo_image_id) → community_images(community_id, id) ON DELETE RESTRICT,
  CHECK (role <> 'head' OR user_id IS NOT NULL),               -- a head needs an account
  CHECK (user_id IS NOT NULL OR COALESCE(display_name_th, display_name_en) IS NOT NULL)
)
```

`cu_details` is an object with `researchProjects` and `collaborations` (arrays of `{ th, en }`), `advisor`, `faculty` and `major` (`{ th, en }` or null) and `graduationYear` (number or null). The validator owns its shape.

### 5.4 Timeline, videos and links (new)

```sql
community_timeline_items (
  id               INT PK AUTO_INCREMENT,
  community_id     INT NOT NULL, FK → communities ON DELETE CASCADE,
  period_label     VARCHAR(40) NOT NULL,              -- e.g. "2024"
  title_th         VARCHAR(255) NOT NULL,
  title_en         VARCHAR(255) NULL,                 -- falls back to Thai, as products do
  description_th/en TEXT NULL,
  image_id         BIGINT UNSIGNED NULL,
  display_position INT UNSIGNED NOT NULL,
  created_at, updated_at,
  KEY (community_id, display_position),
  FK (community_id, image_id) → community_images(community_id, id) ON DELETE RESTRICT
)

community_videos (
  id                 INT PK AUTO_INCREMENT,
  community_id       INT NOT NULL, FK → communities ON DELETE CASCADE,
  provider           ENUM('youtube') NOT NULL DEFAULT 'youtube',
  video_key          VARCHAR(32) ASCII NOT NULL,       -- CHECK '^[A-Za-z0-9_-]{11}$'
  title_th           VARCHAR(255) NOT NULL,
  title_en           VARCHAR(255) NULL,
  thumbnail_image_id BIGINT UNSIGNED NULL,             -- empty: Glocal uses YouTube's thumbnail
  display_position   INT UNSIGNED NOT NULL,
  created_at, updated_at,
  UNIQUE (community_id, provider, video_key),
  KEY (community_id, display_position),
  FK (community_id, thumbnail_image_id) → community_images(community_id, id) ON DELETE RESTRICT
)

community_links (
  id               INT PK AUTO_INCREMENT,
  community_id     INT NOT NULL, FK → communities ON DELETE CASCADE,
  kind             VARCHAR(30) ASCII NOT NULL,        -- validator list: website, facebook, instagram, line,
                                                      --   line_oa, youtube, tiktok, phone, email, learn_more, other
  value            VARCHAR(500) NOT NULL,
  label_th/en      VARCHAR(100) NULL,
  is_public        TINYINT(1) NOT NULL DEFAULT 1,     -- phone and email default to 0
  display_position INT UNSIGNED NOT NULL,
  created_at, updated_at,
  KEY (community_id, is_public, display_position)
)
```

`kind` is checked by the validator, not an enum, so a new kind is a code change without a schema change. Web kinds require `https://` URLs; `phone`, `email` and `line` values are validated by kind.

### 5.5 `image_retirements` (replaces `product_image_retirements`)

```sql
image_retirements (
  id            BIGINT UNSIGNED PK AUTO_INCREMENT,
  resource      ENUM('product','community') NOT NULL,
  resource_id   INT NOT NULL,
  relative_path VARCHAR(1024) NOT NULL,
  delete_after  DATETIME NOT NULL,
  needs_review  BOOLEAN NOT NULL DEFAULT FALSE,
  KEY (needs_review, delete_after, id)
)
```

The reference check looks in the resource's image table (`product_images` or `community_images`). The upgrade moves existing rows with `resource = 'product'`.

### 5.6 Schema rules

- **Same community.** Every image reference is a two-column foreign key to `community_images (community_id, id)`, so the database refuses a picture from another community. `RESTRICT` means an image in use can't be deleted: the service clears the reference and retires the image in one transaction.
- **CHECK and foreign keys.** MySQL rejects a `CHECK` on a column whose foreign key has a referential action, so `community_members.user_id` changes from `CASCADE` to `RESTRICT`. Accounts are deactivated, never deleted (O5), so behavior doesn't change.
- **Canonical seed order.** Parent tables come first, so `community_images` precedes `community_members`. `community_members`' create and insert files move after it, and the courses proposal's planned numbers (31–37) shift to follow.
- **Upgrade.** One upgrade file creates the new tables, rebuilds `community_members` (production has no rows) and moves the retirement table. Rehearse it on a restored copy and compare the result with the canonical CREATE files.
- **Development fixtures.** Profiles, images (files under `./files/communities/`), members with and without accounts, timeline items and links for the nine communities. Glocal's two event items stay development events 9001 and 9002, not products or listings.

### 5.7 Where the JSON goes

| `communities.json` | NetZero |
| --- | --- |
| tagline, story, storyDetails, eventDateTime, needRegister, featured, stats.establishedYear | `community_profiles` |
| image, images | `community_images` (`cover`, `gallery`) |
| leader | a profile-only `community_members` row with `is_leader`; its photo is a `person` image |
| members | profile-only `community_members` rows; photos are `person` images |
| timeline, videos | `community_timeline_items`, `community_videos` |
| link, contact | `community_links` (`learn_more`; phone and email not public) |
| stats counts | not stored; counted from products, courses and members |
| announcements | not moved |

## 6. Image pipeline for every route

### 6.1 Upload

Every image upload route uses this chain:

```
privateNoStore → authenticateToken → imageUploadQuota → validateRequest(params)
  → <Resource>Controller.admit…Upload → createImageUpload({ field, maxCount }) → <Resource>Controller.upload…
```

- **Quota.** `imageUploadQuota` is one per-account budget across all resources: 12 a minute, keyed by account id. It replaces `productUploadQuota`.
- **Admission (C4).** A controller function calls the service's `authorize…ImageUpload({ actor, … })`, which checks the switch, that the resource exists and the actor's rights, before the parser stores anything. Products move to this form, and the convention check's exception is removed.
- **Parser.** `createImageUpload` generalizes `createProductUpload`. It keeps the same request metering and byte limit, file size and count limits, allowed types (JPEG, PNG, GIF, WebP) and the process-wide limit of two active uploads. Error messages are resource-neutral. Staging stays under the upload root, so the final rename is on one filesystem.
- **Service.** It authorizes again inside the write transaction, locking the parent row and rechecking rights. It prepares each file outside the transaction: Sharp validation and re-encoding, which also drops EXIF and GPS data. It commits the file to its final path, then writes the metadata row. On failure it discards committed files unless the commit outcome is unknown, as products do today.
- **File store.** One shared `imageFileStore` adapter owns the upload root, `resolveStoragePath`, prepare, commit (generated `<prefix>_<uuid>.<ext>` names) and the removal of staged, stored and retired files. Resource adapters keep only their path rules and, for products and events, their legacy lookups.
- **Paths.** Products keep theirs. Community files go to `communities/<community_id>/<role>/<role>_<uuid>.<ext>`.
- **Limits.** Up to 10 files per request (`MAX_UPLOAD_FILES`). A community gallery holds at most 60 images (the largest today has 41).
- **Switches.** `PRODUCT_IMAGE_METADATA_UPLOADS_ENABLED` (existing) and `COMMUNITY_IMAGE_UPLOADS_ENABLED` (new), each falling back to `IMAGE_METADATA_UPLOADS_ENABLED`.

### 6.2 Delivery

- **One path for every image GET.** `<Resource>Controller.send…` asks the service for `{ filePath, mimetype, version }` from the metadata row, then calls `sendImage`. Products and events keep their legacy lookup only while their read switch is off. Headers and errors are the same everywhere: `404` JSON with `no-store`, `416` and `503`.
- **One `imageOptions` handler** for every image route.
- **One URL builder (C2).** A shared serializer helper builds `${publicApiBase}${path}?v=${version}`, without `v` for unindexed legacy files. Validators accept an optional positive-integer `v` and ignore it for the lookup.

  | Resource | Paths |
  | --- | --- |
  | Products (unchanged) | `/products/:id/thumbnail`, `/products/:id/cover`, `/products/:id/images/:imageId` |
  | Events (unchanged) | `/events/:id/thumbnail`, `/events/:id/poster` |
  | Communities (new) | `/communities/:communityId/images/:imageId`, for every community image and member photo |

- **Visibility (C8).** A community image is served publicly only when the community is active. A `person` image is served publicly only while its member row has `show_on_glocal` on, a display name or a recorded agreement (`glocal_consent_at`), and, if linked, an active account. Other community images of an active community are served whether or not the page is published, so editors can preview drafts with plain image URLs.
- **Budget (C3).** `apiAdmission` sends `GET`, `HEAD` and `OPTIONS` requests on image paths (the paths above and the signed-in member photo preview) to a new image limiter, configured by `IMAGE_RATE_LIMIT_MAX` over the API window. Image requests no longer count against the general budget. Default proposed: 2,000 per IP per 15 minutes.

### 6.3 Retirement

- Replacing a fixed image (cover, timeline image, video thumbnail or member photo), or deleting any image or its owner, records the old path in `image_retirements` in the same transaction. The existing cleanup script, generalized, removes a file after `delete_after` when no row points to it.
- `IMAGE_RETIREMENT_ENABLED` turns this on, with `PRODUCT_IMAGE_RETIREMENT_ENABLED` kept as the product override. While it's off, nothing is recorded, as for products today.

## 7. API

### 7.1 Public Glocal reads

No token, `Cache-Control: public, max-age=60`, catalog budget (P20).

| Method and path | Returns |
| --- | --- |
| `GET /api/v1/glocal/communities` | Published, active communities ordered by `glocal_order`, then id: `id`, `slug`, `name`, `type`, `region`, `province`, `tagline`, `cover` (`{ url, width, height, alt }` or null) and `isFeatured`. Paged like the product catalog. |
| `GET /api/v1/glocal/communities/:slug` | The summary fields, plus `story`, `storyDetails`, `schedule`, `establishedYear`, `registrationOpen`, `gallery`, `leaders`, `members`, `timeline`, `videos` and public `links`. Leaders and members are shown rows only, with `displayName`, `title`, `occupation`, `expertise` and `photo`; leaders also carry `cuAlumni` and `cuDetails`, which holds only `researchProjects` and `collaborations` (what Glocal renders; advisor, faculty, major and graduation year stay in the editor). `displayName` is the entered display name, each language falling back to the other; the account's own name is used only for a row with no display name when the member's agreement is recorded (`glocal_consent_at`), and a shown row with neither is left out of every public read, photo included. Videos carry `provider`, `key`, `title` and `thumbnail`. Unpublished, archived and unknown slugs return `404`. |
| `GET /api/v1/glocal/products` | Unchanged, except that image URLs carry versions. |

`GET /api/v1/communities` and `GET /api/v1/communities/:slug` keep serving NetZero's client. Glocal stops reading them.

### 7.2 Profile editing

Signed in, `no-store`. Heads of the community and admins (U6), unless marked. On an archived community, heads are refused with `409`; admins may still edit.

| Method and path | Notes |
| --- | --- |
| `GET /communities/:communityId/profile` | Everything, drafts and non-public links included. |
| `PATCH /communities/:communityId/profile` | Text fields. The body carries `version`; a mismatch returns `409`. |
| `PATCH /communities/:communityId/glocal` | **Admin only.** `glocalStatus`, `isFeatured`, `glocalOrder`. Publishing requires a tagline, a story and a cover (C15). |
| `POST`, `PATCH`, `DELETE` `/communities/:communityId/timeline[/:itemId]` | |
| `PUT /communities/:communityId/timeline/order` | The full ordered id list; `409` when it doesn't match the current items. |
| The same four for `/videos` and `/links` | A video takes a YouTube URL or id; the server stores the 11-character key. |
| `POST /communities/:communityId/images/cover` | Upload chain. Replaces and retires the old cover. |
| `POST /communities/:communityId/images/gallery` | Upload chain. Up to 10 per request, 60 in total. |
| `PUT /communities/:communityId/images/gallery/order` | |
| `PATCH /communities/:communityId/images/:imageId` | Alt text. |
| `DELETE /communities/:communityId/images/:imageId` | Gallery images. An image in use is removed through its owner's route. |
| `PUT`, `DELETE` `/communities/:communityId/timeline/:itemId/image` | Upload chain. |
| `PUT`, `DELETE` `/communities/:communityId/videos/:videoId/thumbnail` | Upload chain. |

### 7.3 Members (now keyed by `:memberId`)

| Method and path | Who | Notes |
| --- | --- | --- |
| `GET /communities/:communityId/members` | head, admin | Profile-only rows included (`LEFT JOIN users`). Admins also see account email; heads never see email or phone. |
| `POST /communities/:communityId/members` | head, admin | Either `{ email, role }` for an existing account (O3, per-head limit), or a profile with no email (role `member`). |
| `PATCH /communities/:communityId/members/:memberId` | head, admin; the linked member for `showOnGlocal: false` only | Role, `isLeader`, profile fields, `cuAlumni`, `cuDetails`, `showOnGlocal` (on requires `memberAgreed: true`, P8), `displayOrder`. |
| `DELETE /communities/:communityId/members/:memberId` | head, admin, the linked member | Last-head rule. |
| `PUT /communities/:communityId/members/:memberId/account` | head, admin | `{ email }`. No acceptance (U5). Per-head limit, records `linked_by` and `linked_at`, never reveals the account's email or phone. `409` when the account is already a member of the community or the row is already linked. |
| `DELETE /communities/:communityId/members/:memberId/account` | admin, the linked member | A head must be demoted first. The member's own unlink hides the profile and clears consent, or deletes a row with no display name; an admin's unlink keeps the profile and needs a display name (C17). |
| `PUT`, `DELETE` `/communities/:communityId/members/:memberId/photo` | head, admin | Upload chain; image role `person`. A new photo replaces the file of the member's existing photo row (same image id, higher version, old file retired), like a cover; a member without a photo gets a new row. |
| `GET /communities/:communityId/members/:memberId/photo` | head, admin, the linked member | Signed-in preview with `no-store`, whether or not the member is shown (C8). |

The `/members/:userId` paths are replaced. NetZero's client changes in the same release, and neither is in production yet.

`GET /communities/my` items gain `memberId` (the caller's own member row) and `showOnGlocal`, so a linked member can find their row for the self-service actions above. The change is additive: `community` and `role` are unchanged.

### 7.4 Enforcement

- `CommunityAccessService` stays the one place that answers "what is this account's role here?". A new service owns profile, timeline, videos, links and community images; the members logic stays with the existing community service. File names follow the convention check.
- Every write locks the community row `FOR SHARE` and checks rights inside the transaction, as products and events do.
- A profile-only row can never match a rights check, because every check matches the signed-in account's id. A route test locks this in.
- Errors use the existing typed application errors: `403` denied, `404` unknown, `409` for version, order, link and last-head conflicts.

## 8. NetZero client

- The community management page gets Profile, Images, Timeline, Videos and Links tabs. Admins also see publish, featured and order controls.
- The Members tab adds profile-only members, the leader flag, occupation and CU fields, photo upload, and linking or unlinking an account by email.
- Member photo previews use the signed-in preview route; other community images use their public URLs.
- Product and community uploads share one client helper with the same handling for `400`, `403`, `409`, `413`, `429` and `503`.

## 9. Glocal changes

- **Settings.** Remove `GLOCAL_CATALOG_SOURCE`. `GLOCAL_CATALOG_NETZERO_BASE_URL` becomes required at runtime; when missing or invalid, pages show the unavailable state and the log names the variable, as today. Builds still need no NetZero. `GLOCAL_CATALOG_LEGACY_PRODUCT_IDS` stays. The production mapping has no entries for the two event ids, so their old links go to `/showroom`.
- **Removed.** `communities.json`, `products.json`, `public/images/communities/`, `public/images/products/`, the bundled branches in the data service, and the helpers that only read that JSON (`searchAll`, `getStats`, `getProductsByCommunity`). The source manifest test is updated. Courses and articles stay; a course's `communityId` still matches a community slug.
- **Reader.** Refreshing values (60-second refresh, one-hour maximum staleness) for the product list, the community list and each community's detail. A detail value is created on first use for a slug in the list and dropped when the slug leaves it.
- **Pages.**
  - `/communities` redirects to the first featured community, or else the first in order.
  - The sidebar comes from the list, and the page from the detail read. A slug that isn't published returns `404`.
  - The products tab filters the product list by slug. The courses tab is unchanged.
  - Past one hour without NetZero, the list or detail shows the unavailable state (C14).
- **Mapping (C7).** Product images, member photos, community images and video thumbnails are accepted only under `GLOCAL_CATALOG_NETZERO_PUBLIC_BASE_URL`. Glocal builds the embed URL from the YouTube key; a video without a NetZero thumbnail shows a placeholder, never an image from YouTube's host. The register button comes from `registrationOpen`, "Learn more" from the `learn_more` link, and other public links appear as a list below the story (C9). The types drop stats, contact and announcements.
- **Products.** Every product card, `ItemCard` included, shows the placeholder image when a product has none.
- **Placeholder (user decision, 2026-12-17).** When NetZero has no image for a slot, Glocal shows one general placeholder image served from Glocal's own public folder, with empty alt text. No other host and no per-category stock images.
- **Events.** None shown (U3).

## 10. Importing Glocal's current content

- **Script.** `netzero-server/scripts/importGlocalCommunities.js` takes the path of a Glocal checkout (it reads `communities.json` and `public/images/communities/`), the id of the admin account recorded as the actor, and `--dry-run`. It calls the profile and member services and the shared file store, so every file is validated, re-encoded and indexed like an upload.
- **Per community, matched by slug:**
  - Profile text, published for the nine (C12).
  - Cover and gallery, in JSON order.
  - The leader as a shown profile-only member with `is_leader` and empty consent fields; members as hidden profile-only rows (C13).
  - Timeline items, videos, and links: `link` as a public `learn_more` link, valid `contact` values as non-public links (C9).
  - Stats and announcements are skipped.
- **Re-runs.** Without `--replace` a run only inserts rows and creates files. A community that already has a profile keeps its profile text, and the run adds only what is missing (a cover if none, the gallery if empty, people not matched by display name, timeline items, videos and links not there yet, publishing when complete), so re-running completes a community that a failed run left half imported. `--replace` also updates the profile text and matched people, for development only. Before any write, and in the dry run, the script checks that it can stage a file and hard-link it into the upload root. The dry run reports counts and missing files.
- **Production.** Back up the database and the upload root first. Copy Glocal's image folder to the host and verify checksums before running; the 2026-12-16 image copy incident applies. Follow the [deployment guide](../DOCKER-AND-DEPLOYMENT-GUIDE.md).

## 11. Rollout order

1. **Schema.** Apply the `events` drift upgrade (C16), then the upgrade file: new tables, the `community_members` change and the retirement table move. Rehearse both on a restored copy, then apply them to production after a backup.
2. **NetZero server.** Release the communities code already on `main` together with this change, through the Jenkins production job (U10). Community uploads stay off in production until step 4.
3. **NetZero client.** Release it with the server, because the member routes change.
4. **Import.** Run it in development, then in production. Turn community uploads on. The import publishes the nine pages.
5. **Check NetZero production.** Both Glocal routes, image URLs and versions, the visibility rules and both request budgets.
6. **Glocal.** Release the version without JSON, with `GLOCAL_CATALOG_NETZERO_BASE_URL` and the legacy mapping in the protected production environment. The previous Glocal release, with bundled data, stays the rollback target until NetZero has served Glocal for an agreed period.

Turning on product image uploads in production remains a separate decision under the [Products API plan](2026-11-17-products-api-reliability-and-security.md)'s audit gate.

## 12. Verification

**NetZero**

- **Schema.** Replaying the canonical CREATE files gives the same schema as the upgraded database. Tests cover each `CHECK` and foreign key: a head without an account, a profile-only row without a name, an image from another community, and deleting an image in use.
- **Authorization matrix.** Every route in 7.2 and 7.3, for a head of the community, a head of another community, a plain member, an admin and a signed-out caller, and on an archived community. A profile-only row has no rights.
- **Image parity.** One shared table of cases, run for product, community and member photo uploads: wrong type, oversized request, pixel limit, interrupted upload, failure after the file commit, unknown commit outcome, quota, switch off, retirement on replace and delete, a new URL version after replacement, `OPTIONS` headers, `404` JSON with `no-store`, and a range request.
- **Visibility.** A hidden member's photo returns `404` publicly and `200` through the signed-in preview. An archived community's images return `404`. An unpublished community's detail returns `404`.
- **Budgets.** Image requests don't use the general budget; the image budget applies to them.
- **Conventions.** The convention check passes with the product exception removed.
- **Import.** The dry run matches the JSON counts. A second run changes nothing. The image row count equals the number of image references found (a file used twice counts twice); missing source files are listed.

**Glocal**

- The mapper rejects image URLs outside the NetZero base.
- Pages render from NetZero fixtures, and show the unavailable state after an hour without NetZero.
- Old links redirect, and the event ids go to `/showroom`.
- An architecture test finds no import of the removed JSON. The manifest is updated.
- `npm run build` passes with no NetZero settings.

## 13. Coordination

- **[2026-12-16 communities design](2026-12-16-communities-and-glocal-products-design.md).** Add "replaced by" notes to P6, O4 and the JSON fallbacks in section 9. Section 11 here replaces its rollout step 7.
- **[Courses proposal](2026-11-12-courses-api.md).** Its image rule cites O4. When NetZero hosts course images, they follow section 6 here. Its seed numbers shift (5.6). Its phase 1 is otherwise unchanged.
- **[Products API plan](2026-11-17-products-api-reliability-and-security.md).** The upload parser, quota and retirement move to the shared pipeline. Its acceptance tests must keep passing.
- **Plans.** NetZero server, NetZero client and Glocal client plans follow this design and link here. The [Glocal client plan index](../../../../glocal-project/docs/client/implementation-plans/CURRENT.md) links to it.

## 14. Left to the builder

- The image budget's number and window, the gallery cap (60 proposed) and the staging folder name.
- Service and file names within the convention check, and seed file numbers within the ordering rule.
- The editor's layout, and how the per-slug detail cache is created and dropped.
- The order of plan tasks within each rollout step.
