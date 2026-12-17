# Communities, community members and Glocal products: design

**Status** Proposed design for review, 2026-12-16 (Asia/Bangkok). Revised the same day after an architecture and security audit against the current code. The user then accepted the recommended answers to O1–O6, confirmed D9, and asked for the server part to be built and tested in development first ([server implementation plan](2026-12-16-communities-server-implementation.md)). The server part is built and tested in development on branch `communities` ([development result](../architecture-logs/code-changes/2026-12-16-communities-server-dev.md)); the [NetZero client plan](../../client/implementation-plans/2026-12-16-communities-client-implementation.md) is built and tested in development on branch `communities-client` ([client result](../../client/architecture-logs/code-changes/2026-12-16-communities-client-dev.md)), and the [Glocal plan](../../../../glocal-project/docs/client/implementation-plans/2026-12-16-glocal-netzero-catalog.md) is built and tested in development on Glocal branch `communities` behind `GLOCAL_CATALOG_SOURCE` ([Glocal result](../../../../glocal-project/docs/client/architecture-logs/code-changes/2026-12-16-glocal-netzero-catalog-dev.md)). Section 9 differs in one approved way: Glocal shows members only from NetZero, never from its JSON. All three were merged to `main` and pushed on 2026-12-16. The production database then received the schema upgrades and the Glocal catalog data decided in section 11; production code is not deployed ([merge and production result](../architecture-logs/code-changes/2026-12-16-communities-merge-and-production-data.md)).

**Owner** The NetZero server owns this canonical cross-stack design: schema, API and authorization. The NetZero client and Glocal (showroom, product and community pages) are affected and link here from their plan indexes.

**Rules** Audited on 2026-12-16 against the installed general-architecture release `cb12176d2800744641bec459e8a6ea892cccecc878c740e99e8be4cbce744dd8`, at the user's request. NetZero's adoption in [AGENTS.md](../../../AGENTS.md) still names `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c`. Both releases have the same layer guidance; the newer one adds the authentication control record in section 13. Also Superpowers 7.0.1, the [NetZero architecture](../../GENERAL_ARCHITECTURE.md) and the [Glocal architecture](../../../../glocal-project/docs/GENERAL_ARCHITECTURE.md). Preserve existing `/api/v1` field names, routes and status codes; this design only adds fields and routes. Bind validated MySQL `LIMIT`/`OFFSET` values as decimal strings. New files must pass the NetZero [API convention check](../../../tests/architecture/checkApiConventions.cjs). Follow the per-table canonical CREATE/INSERT seed rule and ship live schema changes as reviewed files in `netzero-server/sql/upgrades/`. This document does not authorize production actions, commits or deployment.

## 1. Why

Glocal's showroom and community pages show products and people from a bundled JSON file. NetZero already holds the real products, events and reservations for several of the same communities, but it has no notion of a community. A product links only to the account that created it, and `community_head` is an account-wide label that only shows or hides menus in the NetZero app.

This change makes communities real in NetZero, so that:

- products and events can belong to a community,
- a community's heads manage that community's products, events and members,
- Glocal reads its products and community members from NetZero instead of a file.

## 2. Decisions

### Decided by the user

| # | Decision |
| --- | --- |
| D1 | NetZero gets a `communities` table. Glocal's community ids (for example `hmong-nan-khun-sathan`) become its slugs. |
| D2 | `community_members` records which account belongs to which community and in what role. It governs community functions only. It is not membership of the platform. |
| D3 | `community_head` moves out of `users.role` into `community_members`, and current heads are transferred. `users.role` keeps `user`, `admin` and `seller`. Removing `community_head` is the only change to the `users` table. |
| D4 | A head can have any platform role. Rights inside a community come only from `community_members`. |
| D5 | A product may or may not belong to a community. A head can add, edit and delete the products of their community. |
| D6 | The creator of a product keeps rights over it. A product without a community is managed by its creator and by admins, including its reservations. |
| D7 | Events belong to a community. A head can create, edit and delete any event of their community. |
| D8 | A one-to-one `product_glocal_listings` table holds the product fields that only Glocal needs. |
| D9 | People shown as community members on Glocal become NetZero accounts in `community_members`, rather than profiles in a file. Confirmed by the user on 2026-12-16. |

### Proposed by this design (review these)

| # | Proposal | Reason |
| --- | --- | --- |
| P1 | Community roles are `head` and `member` only. | Only these two have a defined purpose. A `manager` role can be added to the enum later. |
| P2 | Keep the existing `event_products` link. A product can be sold at no event, one event or several. The product's side adds it to an event; the event's side approves it. | NetZero already models this with an event price, set-aside stock and a pending/confirmed status. It lets one community's event (a fair, a trade trip) sell products of other communities. |
| P3 | The event creator (organizer) keeps rights over their own event, like D6 for products. | Symmetry with D6, and existing organizers keep the access they have today. |
| P4 | A member of a community may put their own product into that community. Accounts outside a community cannot put products into it. | Members' produce belongs to the community; outsiders must not attach products to a community they are not part of. |
| P5 | Only a head of the product's community, or an admin, edits the Glocal listing and publishes it. Products without a community can be published by an admin only. | Glocal presents community products; heads vouch for what represents their community. |
| P6 | Community profile content (story, leader, timeline, videos, photos, contact) stays in Glocal's JSON for now. NetZero stores the community basics and its members. | Keeps Glocal's community pages unchanged and the first release small. Moving the full profile is a later change. Replaced by the [2026-12-17 design](2026-12-17-community-profiles-and-glocal-netzero-only-design.md): NetZero now stores the full profile, and Glocal's JSON is removed. |
| P7 | Transferred heads get the platform role `seller`. | `community_head` currently unlocks the seller dashboard; `seller` keeps that. Their head powers come from `community_members`. |
| P8 | A member appears on Glocal only when `show_on_glocal` is on, and only with public display fields. A head or admin can switch it on only by confirming that the member agreed; the server records who confirmed it and when. The member can always switch it off. | Consent, and no account email, phone or address on a public page. Many members will not use NetZero themselves, so a head records their agreement. |
| P9 | Every new event requires a community, enforced by a server setting (`EVENT_COMMUNITY_REQUIRED`, off by default) that is switched on after rollout steps 3 and 4. Until then `community_id` is optional. Existing events without one are managed by their organizer and admins until a community is assigned. | Implements D7 without breaking event creation before the client and the community data exist. |
| P10 | The `communities` CREATE file is numbered `00-` so it runs before `02-events` and `03-products`. The other new tables take the next free numbers, `29-` and `30-` (`28-` is `product_image_retirements`). Replaced by the [2026-12-17 design](2026-12-17-community-profiles-and-glocal-netzero-only-design.md) (5.5, 5.6): `28-` is `image_retirements`, `29-community_images` is new and `community_members` moves to `31-`. | The seed rule orders CREATE files so foreign-key parents come first; renumbering existing files would be more disruptive. |
| P11 | When a community is archived, its existing products and events stay managed as before, it disappears from Glocal, and it accepts no new products, events or members. | Archiving must never leave products or events without a manager. Communities are archived, not deleted. |
| P12 | `GET /api/v1/products/my` returns every product the caller can manage: their own plus those of communities they head. `GET /reservations/my-products` widens the same way. | Heads must see and edit their community's products in the existing seller dashboard; an admin owns most current products. The result is unchanged for accounts that head no community. |
| P13 | Moving a product into, out of, or between communities unpublishes its Glocal listing in the same transaction. A head of the new community, or an admin, publishes it again. Removing a member does not change their products. | Keeps P5: a product never appears under a community whose head did not publish it. |
| P14 | Building Glocal's reservation action is out of scope. The public catalog carries `reservable` for a later flow. | Glocal has no Reserve button today; only its BFF reservation routes exist. |
| P15 | Product surveys are unchanged: private survey answers stay visible to the product's creator and admins, and the chat server does not read `community_members`. The client's "skip survey" button shows for admins and heads of the product's community. | Keeps the chat server out of this release. The button is one of the seven `community_head` checks being replaced. |
| P16 | Release step 2 only after the pipeline and Products API changes already merged to `main` have reached staging, so this release carries no untested changes from those plans. | Problems found in staging can then be traced to one change set. |
| P17 | Event image upload is not part of this release. Heads and organizers edit event details only. | NetZero has no event image upload today, only read routes, and production has no event photos. An upload path like the product one is a later plan. |
| P18 | The seller side of a reservation is anyone who can manage its product: its creator, a head of its community, or an admin. They can do everything the creator can do today: view, list, edit, delete, confirm, cancel and change status. | One rule for every reservation route, so heads can fulfil their community's orders. Whether they may reserve a product they manage is O2. |
| P19 | Heads and organizers find the events they can manage through a new `GET /api/v1/events/my`. `/user-events/my-events` keeps meaning "events I joined". | The event dashboard lists joined events today, so heads would not see their community's events. |
| P20 | Glocal reads NetZero's public data only from its server, with shared caching. One call returns the product list and one returns communities with their public members, refreshed on a short period (proposed 60 seconds). If NetZero fails, Glocal shows the last good data for at most 1 hour, then the unavailable state. NetZero sends `Cache-Control: public, max-age=60` on these reads and gives them their own rate budget. Signed-in calls stay live and uncached. | NetZero's load then depends on the refresh period, not on visitors: about two calls a minute instead of one or two per page view. Production allows 100 requests without a token per IP in 15 minutes, and all of Glocal's server calls come from one IP. The 1-hour limit stops a withdrawn member (P8) or an unpublished product from staying visible through a long outage. |
| P21 | Accept that Glocal asks the 11 transferred heads to sign in again once after step 4. Their NetZero sessions continue. Tell them beforehand. | Glocal ends a browser session when a refreshed role differs, so changed privileges take effect only through a fresh sign-in. That safeguard stays. |

### Decided after the audit (2026-12-16)

The user accepted the recommended answer to each question.

| # | Question | Answer | Reason |
| --- | --- | --- | --- |
| O1 | Which buyer details do heads and event managers see? Reservations carry the buyer's name, email, phone and shipping address. | Heads see the same reservation fields as the product's creator for their community's products. The event reservation view shows buyer contact details only for products the viewer can manage; for other products at the event it shows quantity, delivery option and status. | Heads fulfil their community's orders (P18). An event can sell other communities' products (P2), whose buyers did not deal with that event's managers. |
| O2 | May someone who manages a product reserve it? Today only its creator is blocked. | No. Its creator and the heads of its community cannot reserve it. Admins keep today's behavior, because they can manage every product and would otherwise never be able to reserve. | Otherwise a head can reserve their community's product and confirm the reservation themselves. |
| O3 | How do heads add members by email? A `404` for an unknown email tells any head whether that email has an account, and the account holder is not asked. | Keep adding by email, because many members will not use NetZero themselves (D9). Add a per-head rate limit, record who added each member (a new `added_by` column) and when, never show heads the account's email or phone, and let the member leave at any time. The alternative is an invitation the account must accept. | Balances D9 against probing for accounts. |
| O4 | What may `photo_url` hold? | Only a Glocal asset path in this release. Uploaded member photos are a later change. Replaced by the [2026-12-17 design](2026-12-17-community-profiles-and-glocal-netzero-only-design.md): `photo_url` is dropped and member photos are NetZero images. | Any absolute URL would put an arbitrary external image on a public Glocal page. |
| O5 | What happens to the memberships of a deactivated account? Deleting an account only deactivates it (`isActive = 0`), so `ON DELETE CASCADE` never runs. | Rights checks, the last-head count and public member lists ignore inactive accounts. Deactivation is never blocked; communities left without an active head are listed for admins. | A deactivated head would otherwise keep counting as the last head and could stay on Glocal. |
| O6 | Does `price_on_request` also block NetZero reservations? It sits in the Glocal-only table (D8). | No. It changes only what Glocal shows: the price note, and `reservable: false` in the catalog. NetZero reservations keep using the product's price. | Keeps D8 and keeps ReservationService independent of Glocal listing data. If NetZero should block these reservations too, move the field to `products` instead. |

## 3. Goals, non-goals and anti-goals

**Goals**

- Communities, members, and community links on products and events exist in NetZero, with server-enforced rights.
- The 11 current community heads are transferred and `community_head` is removed from `users.role` without signing anyone out of NetZero. Glocal asks them to sign in again once (P21).
- Glocal's showroom, product pages and community product and member lists read from NetZero.

**Non-goals**

- No role table and no other change to `users`.
- No community story, leader, timeline or video content in NetZero (P6).
- No change to sign-in, token structure, ASEM, or the Glocal BFF identity contract.
- No change to the chat server or to who sees product survey answers (P15).
- No reservation action on Glocal (P14).
- No event image upload (P17).
- No renaming of existing `/api/v1` fields; existing responses only gain fields.

**Anti-goals** (a failure even if everything else works)

- A creator loses access to a product they created.
- Someone already signed in to NetZero is signed out or rejected because of the role removal.
- A seller's email, phone or address appears on Glocal.
- Glocal keeps showing a withdrawn member or an unpublished product for more than an hour, even while NetZero is down (P20).
- An account outside a community attaches a product or event to it.
- Archiving a community leaves products or events that nobody can manage.

## 4. Current state (verified 2026-12-16 from code and seed SQL)

- **Roles.** `users.role` is `enum('user','admin','seller','community_head')`; there is no role table. Server permission checks only test `admin`. `seller` and `community_head` only show or hide menus in seven NetZero client files. Both APIs also list the allowed roles in their token check ([main](../../../netzero-server/src/security/jwtProfile.js), [chat](../../../netzero-chat-server/src/security/jwtProfile.js)).
- **Tokens.** Access tokens live up to 15 minutes and refresh tokens up to 7 days; both carry the role. A refresh re-reads the account from the database ([SessionService](../../../netzero-server/src/services/SessionService.js)), so a role change takes effect at the next refresh. A refresh token issued with a role that is no longer accepted fails verification.
- **Products.** `user_id` is the creator; `project_id` is unused and has no table. One function lets the creator or an admin edit ([ProductService](../../../netzero-server/src/services/ProductService.js)). It also runs before an image upload is accepted, so no file is stored for anyone else (the upload check is now `ProductController.admitImageUpload`, per the [2026-12-17 design](2026-12-17-community-profiles-and-glocal-netzero-only-design.md)). Production keeps the image-metadata switches off, so product image uploads are paused there.
- **Events.** `organizer_user_id` is the organizer. The organizer or an admin may manage the event ([EventService](../../../netzero-server/src/services/EventService.js)), and the update, cancel and delete queries themselves require the organizer or an admin ([Event model](../../../netzero-server/src/models/Event.js)). Event images can only be read; there is no event image upload. The event dashboard lists the events a user joined (`/user-events/my-events`). Only the organizer or an admin sees an event's participants.
- **Event products.** A many-to-many link with event price, set-aside stock and `pending`/`confirmed` status. The product owner or an admin adds it. It is confirmed immediately when the adder can manage the event; otherwise it waits for the organizer. Removal is blocked while reservations are pending ([EventProductService](../../../netzero-server/src/services/EventProductService.js)).
- **Reservations.** Buyers choose pickup, delivery or event. The product's creator or an admin can view, edit, delete, confirm and cancel its reservations, and the creator cannot reserve their own product. `/reservations/my-products` lists by product owner ([ReservationService](../../../netzero-server/src/services/ReservationService.js)). Reservation responses include the buyer's name, email, phone and shipping address ([reservation model](../../../netzero-server/src/models/ProductReservation.js)).
- **Request limits and conventions.** In production, requests without a token share a limit of 100 per IP in 15 minutes ([API admission](../../../netzero-server/src/middleware/apiAdmission.js)). CI runs the [API convention check](../../../tests/architecture/checkApiConventions.cjs). It requires PascalCase filenames in `services/`, lets a route file use only the controller and validator with its own name, and lets a controller call only the service with its own name.
- **Data snapshot** (2026-09-28, anonymized). 24 products: an admin account owns 20 and community head user 20 owns 4. There are 11 community heads. No community is recorded anywhere except in product titles. There are no preset events.
- **Glocal.** The JSON has 12 products and 9 communities. Five product community ids have no community entry (`hmong-nan-pang-kae`, `mani-phruk-thung-chang`, `mahachai-witthayakom-school`, `chiangmai-bioveggie`, `index-creative-village`). There are 8 member profiles across 3 communities. The showroom is prerendered at build time with `dynamicParams = false`. The public catalog must render independently of the sign-in backend ([Glocal architecture](../../../../glocal-project/docs/GENERAL_ARCHITECTURE.md)). When a token refresh returns a different role, Glocal ends the browser session and asks for a fresh sign-in ([renewal service](../../../../glocal-project/src/server/services/renewalService.ts)).

## 5. Data model

All tables use `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci` and `INT` ids to match `products`, `events` and `users`.

### `communities` (new, `create/00-communities.sql`)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `int AUTO_INCREMENT` PK | |
| `slug` | `varchar(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL`, unique | Glocal's community id. Lowercase words joined by hyphens, checked in the validator and by a `CHECK (REGEXP_LIKE(...))`. Never reused. |
| `name_th`, `name_en` | `varchar(255) NOT NULL` | |
| `type` | `enum('community','group') NOT NULL DEFAULT 'community'` | Glocal's current values. |
| `region` | `enum('north','northeast','central','east','west','south','national') NULL` | |
| `province` | `varchar(100) NULL` | |
| `status` | `enum('active','archived') NOT NULL DEFAULT 'active'` | P11. |
| `created_at`, `updated_at` | timestamps | Same defaults as other tables. |

### `community_members` (new, `create/29-community_members.sql`)

| Column | Type | Notes |
| --- | --- | --- |
| `community_id` | `int NOT NULL` | FK → `communities(id)` `ON DELETE RESTRICT`. |
| `user_id` | `int NOT NULL` | FK → `users(id)` `ON DELETE CASCADE`. |
| `role` | `enum('head','member') NOT NULL DEFAULT 'member'` | P1. |
| `show_on_glocal` | `tinyint(1) NOT NULL DEFAULT 0` | P8. |
| `glocal_consent_by`, `glocal_consent_at` | `int NULL` (FK → `users(id)` `ON DELETE SET NULL`), `timestamp NULL` | Who confirmed the member's agreement, and when (P8). Set when `show_on_glocal` is switched on. |
| `display_name_th`, `display_name_en` | `varchar(255) NULL` | Public name. Falls back to the account's first and last name when empty. |
| `title_th`, `title_en` | `varchar(255) NULL` | Public role description, for example "Hmong hand-embroidery artisan". |
| `expertise` | `json NULL` | Array of `{ "th": string, "en": string }`, at most 10 items. |
| `photo_url` | `varchar(500) NULL` | Public photo: a Glocal asset path only (O4). |
| `display_order` | `int NOT NULL DEFAULT 0` | Order on Glocal. |
| `added_by` | `int NULL` (FK → `users(id)` `ON DELETE SET NULL`) | Who added the member (O3). |
| `joined_at`, `updated_at` | timestamps | |

Primary key `(community_id, user_id)`, plus index `(user_id)`. An account appears at most once per community and may belong to several communities.

### `products` and `events` (changed)

Add `community_id int NULL` with an index and a foreign key to `communities(id)` `ON DELETE RESTRICT` to both tables, in `create/03-products.sql` and `create/02-events.sql`.

### `product_glocal_listings` (new, `create/30-product_glocal_listings.sql`)

| Column | Type | Notes |
| --- | --- | --- |
| `product_id` | `int` PK | FK → `products(id)` `ON DELETE CASCADE`. |
| `is_published` | `tinyint(1) NOT NULL DEFAULT 0` | Shown on Glocal only when on. |
| `is_pinned` | `tinyint(1) NOT NULL DEFAULT 0` | Showroom banner. |
| `title_en`, `description_en` | `varchar(255) NULL`, `text NULL` | The Thai text stays in `products.title` and `products.description`. |
| `glocal_category` | `varchar(50) NOT NULL` | Glocal slug: `vegetable`, `fruit`, `herb`, `textile`, `food-beverage` or `event`; the validator keeps the list. |
| `unit` | `varchar(100) NULL` | For example `100g bundle`. |
| `price_on_request` | `tinyint(1) NOT NULL DEFAULT 0` | When on, Glocal shows the price note instead of a price and the catalog sets `reservable: false`. NetZero reservations are unchanged (O6). |
| `price_note_th`, `price_note_en` | `varchar(255) NULL` | |
| `materials_th`, `materials_en` | `text NULL` | |
| `certifications` | `json NULL` | Array of strings, at most 20. |
| `created_at`, `updated_at` | timestamps | |

`products.isRecommend` supplies Glocal's `featured`. Glocal's unused fields (`moq`, `leadTime`, `dimensions`, `weight`, `localization`, `itinerary`, `contact`) are not stored in this release.

### `users` (changed only in the final rollout step)

`role` becomes `enum('user','admin','seller') NOT NULL DEFAULT 'user'` after the transfer (see section 10).

### Seeds

- **New CREATE files:** `00-communities.sql`, `29-community_members.sql` and `30-product_glocal_listings.sql`, each with a matching INSERT file.
- **`insert/00-communities.sql`:** holds the community presets, meaning Glocal's 9 communities plus the 5 referenced ones once their names are supplied (section 11).
- **INSERT files 29 and 30:** comment-only at first. After step 4, `insert/29-community_members.sql` gets the snapshot heads' memberships, and `insert/02-events.sql` and `insert/03-products.sql` get the assigned `community_id`, so a fresh database matches the live state.
- **Development fixtures:** Glocal's dummy catalog becomes development data. `dev/insert/00-communities.sql` holds development placeholders for the 5 communities Glocal references but does not list. `dev/insert/01-users.sql` gains one account per Glocal member profile. `dev/insert/03-products.sql` and `dev/insert/04-product_images.sql` gain the 12 Glocal products and their images. `dev/insert/06-community_members.sql` holds those members and a head membership for the development community-head account, and `dev/insert/07-product_glocal_listings.sql` holds published listings. [The development database script](../../../scripts/init-dev-database.sh) runs only `dev/insert/01-users.sql` automatically, so add `06-community_members.sql` there too.
- **When the role is removed:** `insert/01-users.sql` and `dev/insert/01-users.sql` change `community_head` rows to `seller`. Update the [seed README](../../../netzero-server/sql/seed/README.md) as well; its table count is also out of date.
- **Live database:** `sql/upgrades/2026-12-XX-communities.sql` adds the schema, and a separate, later upgrade file removes the enum value.

## 6. Who can do what

Definitions:

- **Admin:** `users.role = 'admin'`.
- **Head of X:** a `community_members` row `(X, me, 'head')`, for an active account (O5).
- **Member of X:** any row `(X, me, *)`, for an active account (O5).
- **Creator:** `products.user_id` or `events.organizer_user_id`.

### Products

| Action | Allowed |
| --- | --- |
| Create without a community | Unchanged from today. Tightening creation roles belongs to the Products API plan (section 14). |
| Create in community X, or move a product into X | Member or head of X, or admin (P4). The actor must also be allowed to edit the product. |
| Edit, delete, upload images, change stock | Creator, head of the product's community, admin. |
| Remove from its community | Creator, head of the current community, admin. Any community change unpublishes the Glocal listing (P13). |
| Act on its reservations: view, list, edit, delete, confirm, cancel, change status | Creator, head of the product's community, admin (P18). Which buyer details they see is O1. |
| Reserve it | Anyone except its creator and the heads of its community (O2). Admins as today. |
| See it in "my products" | Creator, head of the product's community (P12). |
| Edit or publish its Glocal listing | Head of the product's community, admin. Admin only when there is no community (P5). |

### Events

| Action | Allowed |
| --- | --- |
| Create | With a community: head of that community, or admin. Without one (allowed only while `EVENT_COMMUNITY_REQUIRED` is off, P9): as today. |
| Edit, cancel, delete | Head of the event's community, the organizer (P3), admin. There is no event image upload (P17). |
| Move to community Y | As for editing. Y must be active, and the actor must also be a head of Y or an admin. |
| See it in "my events" (`GET /events/my`) | Head of the event's community, the organizer (P19). |
| See its participants | Head of the event's community, the organizer, admin. |
| View reservations made at the event | Head of the event's community, the organizer, admin. Read only; buyer details follow O1. |

### Event products (P2)

| Action | Allowed |
| --- | --- |
| Add a product to an event | Anyone who can edit the product. It is confirmed immediately if they can also manage the event; otherwise it is `pending`. |
| Confirm a pending product | Anyone who can manage the event. |
| Change event price or set-aside stock | The product's side (as today). |
| Remove a product from an event | Either side; blocked while reservations are pending (as today). |

### Communities and members

| Action | Allowed |
| --- | --- |
| Create, edit, archive a community | Admin. |
| Add a member, change a role, edit public profile fields, remove a member | Head of X, admin. Adding by email follows O3. |
| Switch a member's Glocal display on | Head of X, admin, only with a confirmation that the member agreed (P8). |
| Leave a community | The member themselves. |
| Switch own Glocal display off | The member themselves, as well as heads of X and admins. |
| Remove or demote the last head | Admin only. A head's action that would leave X with no head is rejected (`409`). |

**Enforcement.**

- **One access service.** `services/CommunityAccessService.js` answers "what is this account's role in community X?" and "can this actor manage this product or event?". The convention check requires this PascalCase `…Service` name. ProductService, EventService, EventProductService, ReservationService and UserEventService call it. Only services call it. Middleware may not import services or models (the one approved exception is the existing pre-upload check), so there is no community middleware.
- **Products.** `assertCanEdit` in [ProductService](../../../netzero-server/src/services/ProductService.js) becomes an async `assertCanManageProduct({ actor, product }, { tx })`. `lockProductForWrite` and `authorizeProductImageUpload` both call it, so this one change covers update, delete, stock, both write steps of an image upload, and the pre-upload check. That check keeps running before Multer stores any file. Product reads return `communityId`.
- **Events.** EventService locks the event row (`Event.lockById`), then checks rights. The update, cancel and delete queries stop requiring "organizer or admin". Instead they confirm that the organizer and community are still the ones checked under the lock.
- **Locked reads in the same transaction.** Inside a write, membership rows are read `FOR SHARE`, as `Event.hasOrganizer` already does, so a head demoted at the same moment cannot complete a write. Model functions that lock require `{ tx }` and never fall back to the pool.
- **One "managed products" filter.** "Created by me, or in a community I head" is one SQL condition in the models. `/products/my`, `/reservations`, `/reservations/my-products` and `/reservations/stats` all use it (P12, P18).
- **SQL stays in the models.** The `Community`, `CommunityMember` and `ProductGlocalListing` models own their SQL.
- **Last-head guard.** It locks the community's head rows (`SELECT … FOR UPDATE`) in the same transaction as the change, then checks and writes.
- **Errors.** Errors use the existing typed application errors: `403` for denied, `404` for unknown, `409` for the last-head rule. Adding an existing member returns an explicit `409` ("already a member"), not the generic duplicate-entry message.

## 7. API

All endpoints use NetZero's existing `success`, `message`, `data`, `timestamp` envelope through `sendSuccess`, and its pagination rules. Lists add `count`, as existing lists do. Joi validation runs through `validateRequest`, which silently drops unknown fields, so every new field must be in its schema. New private routes use `privateNoStore`.

### Existing endpoints: additive changes only

- **Products** (`/api/v1/products` list, detail, `my`, search, by type, recommended): responses gain `community_id` and `community` (`{ id, slug, name_th, name_en }` or `null`). These fields are snake_case to match the existing response. Create and update accept `community_id` (nullable). The list accepts a `community_id` filter. `GET /api/v1/products/my` returns every product the caller can manage (P12).
- **Events** (`/api/v1/events`): responses gain the same two fields. `community_id` is accepted on create and update, and becomes required on create when `EVENT_COMMUNITY_REQUIRED` is on (P9). Add `GET /api/v1/events/my` for the events the caller can manage (P19), declared before `/:id`.
- **Reservations:** `GET /api/v1/reservations`, `/my-products` (now also accepting `limit` and `offset`) and `/stats` cover every product the caller can manage, and every reservation route treats the product's managers as the seller side (P12, P18). Add `GET /api/v1/reservations/event/:eventId`, read only, for people who can manage the event; buyer details follow O1. It sits with the reservation routes because the convention check lets the event controller call only EventService.

### New: communities (camelCase)

| Method and path | Access | Returns |
| --- | --- | --- |
| `GET /api/v1/communities` | Public | Active communities with their public members: `id`, `slug`, `name {th,en}`, `type`, `region`, `province`, `members`. Paged. Glocal reads this one call (P20). |
| `GET /api/v1/communities/:slug` | Public | One community and its public members. A public member has `displayName {th,en}`, `title {th,en}`, `expertise`, `photoUrl` and `role`; never an account id, email or phone. |
| `GET /api/v1/communities/my` | Signed in | The caller's memberships: `{ community, role }`. |
| `GET /api/v1/communities/admin/list` | Admin | Every community, archived ones included, with `activeHeadCount`, so admins find archived communities and those without an active head (O5). Private. |
| `POST /api/v1/communities`, `PATCH /api/v1/communities/:communityId` | Admin | Create, edit, archive. |
| `GET /api/v1/communities/:communityId/members` | Head of X, admin | All members, with account name and the profile fields. Admins also see account email; heads never see account email or phone. |
| `POST /api/v1/communities/:communityId/members` | Head of X, admin | Adds an existing account by exact email with a role, following O3. Rate-limited per head with the same `express-rate-limit` pattern as `productUploadQuota`. |
| `PATCH /api/v1/communities/:communityId/members/:userId` | Head of X, admin; the member themselves for `showOnGlocal: false` only | Role, profile fields, `showOnGlocal`, `displayOrder`. Setting `showOnGlocal: true` also requires `memberAgreed: true` and records the consent fields (P8). |
| `DELETE /api/v1/communities/:communityId/members/:userId` | Head of X, admin, the member themselves | Last-head rule applies. |

Slugs cannot be `my` or all digits, so `/communities/my`, `/communities/:slug` and `/communities/:communityId` never collide.

### New: Glocal listing

`GET` and `PUT /api/v1/products/:id/glocal-listing` (camelCase body), restricted to the people in P5. `PUT` creates the row if it is missing. The handlers live in ProductController and ProductService, which also unpublish the listing on a community change in the same transaction (P13).

### New: public Glocal catalog

`GET /api/v1/glocal/products` (filters: `communitySlug`, `category`, `featured`, `limit`, `offset`) and `GET /api/v1/glocal/products/:id`. Both are public, send `Cache-Control: public, max-age=60`, and have their own rate budget (P20). They return only products with a published listing, in an active community or with no community. An unpublished or unknown id returns `404`.

```json
{
  "id": 12,
  "community": { "slug": "hmong-nan-khun-sathan", "name": { "th": "…", "en": "…" } },
  "name": { "th": "ยอดฟักทอง บ้านขุนสถาน", "en": "Pumpkin shoots" },
  "description": { "th": "…", "en": "…" },
  "category": "vegetable",
  "price": { "amount": 20, "currency": "THB", "note": null },
  "unit": "100g bundle",
  "materials": null,
  "certifications": [],
  "images": ["https://…/api/v1/products/12/cover"],
  "inStock": true,
  "featured": false,
  "isPinned": false,
  "reservable": true
}
```

Rules for this response:

- **`price.amount`** is a number, not the driver's decimal string. It is `null` when `price_on_request` is on, and `note` then holds the price note.
- **`name.en` and `description.en`** fall back to the Thai text when the English text is empty.
- **`images`** lists only images that have a metadata row: the cover (or the thumbnail when there is no cover), then gallery images by display position. A thumbnail is a small copy of the cover, so listing both would show the same picture twice. This holds whatever the global image-read setting is. They come from one batched query (`ProductImage.findForProducts`), reordered to put the cover first. Their URLs come from a shared `controllers/productSerializer.js`, which both product controllers use.
- **`reservable`** is `false` when `price_on_request` is on.
- **No owner fields:** no account id, name, email, address or coordinates. The catalog has its own serializer and never reuses `serializeProduct`, which includes the owner's email, address and coordinates.

### Files and routes

The [API convention check](../../../tests/architecture/checkApiConventions.cjs) enforces these names and placements.

| Part | Files |
| --- | --- |
| Access checks | `services/CommunityAccessService.js` |
| Models | `models/Community.js`, `models/CommunityMember.js`, `models/ProductGlocalListing.js` |
| Communities and members | `routes/communityRoutes.js` mounted at `/api/v1/communities`, `validators/communityValidator.js`, `controllers/CommunityController.js`, `services/CommunityService.js` (member actions included) |
| Public Glocal catalog | `routes/glocalProductRoutes.js` mounted at `/api/v1/glocal/products`, `validators/glocalProductValidator.js`, `controllers/GlocalProductController.js`, `services/GlocalProductService.js` |
| Glocal listing | The existing product files: `productRoutes.js`, `productValidator.js`, `ProductController.js`, `ProductService.js` |
| Event reservations and "my events" | The existing reservation files, and the existing event files for `/events/my` |
| Image links | `controllers/productSerializer.js` |
| Catalog rate budget | `middleware/rateLimiter.js` and `middleware/apiAdmission.js` |

Add every new route to the [route inventory](../../../tests/architecture/routeInventory.txt).

## 8. NetZero client changes

- After sign-in, load `GET /communities/my` into the auth state. Use the existing session `generation` guard, as `refreshUser` does in [AuthContext](../../../netzero-client/src/contexts/AuthContext.js), so a response that arrives after sign-out or an account switch is ignored. If the load fails, sign-in still succeeds and community menus stay hidden.
- Replace every `community_head` check (seven files):
  - The event dashboard and event menus show for admins or heads of any community.
  - The seller dashboard shows for `seller`, admins, or members of any community.
  - The "skip survey" button shows for admins and heads of the product's community (P15).
  - Remove the role label.

  During the transfer window these checks also accept the old role (section 10).
- **Product form:** an optional community selector, listing communities where the user is a member, or all communities for admins. Warn before a community change that it unpublishes the Glocal listing (P13).
- **Event form:** a community selector listing communities the user heads, or all communities for admins. It is required once `EVENT_COMMUNITY_REQUIRED` is on.
- **Seller dashboard:** heads see their community's products and reservations alongside their own, grouped by community (P12).
- **Event dashboard:** lists `GET /events/my` instead of joined events (P19).
- **New pages:**
  - Community management for heads and admins: members, add by email, role, public profile, remove.
  - Community administration for admins: create, edit, archive.
  - A Glocal listing editor in the product dialog for P5 users.
- **Reservations:** the seller dashboard's reservation list uses the widened `/my-products`.

## 9. Glocal changes

- **NetZero reader (P20).** A server-only catalog adapter and service read the public Glocal catalog and community endpoints without a token. One call returns the product list and one returns the communities with their public members. Every page uses those shared, cached results, refreshed on a short period. While the published catalog fits in one NetZero page (100 items), pages are built from the list; beyond that, page through it or fetch each product, still cached. This reader must not depend on sign-in backend readiness. Signed-in BFF calls stay `no-store` and live, as today.
- **Mapping to Glocal's types.** The service maps responses to Glocal's existing `Product`:
  - `id` becomes a string.
  - `community.slug` becomes `communityId`.
  - `inStock` becomes `available`.

  The unused fields become optional in `Product`.
- **Products.** Replace the product functions in `src/lib/catalog/dataService.ts` (`getAllProducts`, `getProductById`, and the product part of `getCommunityBySlug`) with the NetZero reader.
- **Showroom pages.** `/showroom` and `/showroom/[id]` render on demand with a short revalidation period instead of build-time parameters. Read the installed Next.js 16 guide first, as Glocal's instructions require, and choose the caching mechanism from it.
- **Community pages.** Community story content stays in the JSON (P6). Members come from NetZero when the community has at least one public member; otherwise the JSON members are shown, until those people have accounts. Replaced by the [2026-12-17 design](2026-12-17-community-profiles-and-glocal-netzero-only-design.md): the profile, members and images all come from NetZero, with no JSON fallback.
- **Reservations.** Glocal has no reservation action today, and building one is out of scope (P14). The mapper keeps `reservable` for that later flow.
- **When NetZero is unreachable,** Glocal keeps showing the last good data for at most 1 hour (P20). After that the showroom shows a "products are temporarily unavailable" state, and community pages still render their story. Replaced by the [2026-12-17 design](2026-12-17-community-profiles-and-glocal-netzero-only-design.md): community pages have no bundled fallback and show the unavailable state after one hour.
- **Old links.** Old `/showroom/prod-*` links redirect to the matched NetZero product once the mapping is confirmed (section 11). Unmatched ones go to `/showroom`.

## 10. Rollout order

1. **Schema (additive).** Create the three new tables and add `community_id` to `products` and `events`, both as an upgrade file and in the canonical seed. Nothing else changes, so existing behavior is unaffected.
2. **Server.**
   - Add the access service, the communities and members API, the authorization changes, the additive fields, the Glocal listing and the public catalog.
   - Add the new tables and columns to the [startup check](../../../netzero-server/src/config/pipelineReadiness.js), so this code refuses to start before step 1.
   - Add `EVENT_COMMUNITY_REQUIRED` and the catalog rate budget to `config/env.js`, both `.env.*.example` files and both Compose files.
   - This is safe to deploy before any data exists. No memberships exist yet, so only creators, organizers and admins have rights, as today.
   - `EVENT_COMMUNITY_REQUIRED` stays off, so event creation works as today.
   - Both APIs keep accepting `community_head` in tokens.
   - Release only after the changes already on `main` from the pipeline and Products API plans have reached staging (P16).
3. **NetZero client.** Use membership-based menus and keep the old role as a transitional fallback. Add the selectors and management pages.
4. **Data.** Tell the 11 accounts beforehand that Glocal will ask them to sign in again once (P21). Then apply these in a reviewed upgrade:
   - Insert the communities.
   - Assign existing products and events to communities.
   - Create head memberships from the confirmed list.
   - Set those accounts' role to `seller`.
   - Any account still holding `community_head` and missing from the list also becomes `seller`, without a membership; record those ids for follow-up.
   - Then switch `EVENT_COMMUNITY_REQUIRED` on (P9), and update the canonical seeds (section 5).
5. **Wait.** Wait at least 7 days and 30 seconds after step 4, so every refresh token carrying `community_head` has expired.
6. **Remove the role.**
   - Check that no `users` row still has `community_head`.
   - Apply the enum change.
   - Remove `community_head` from both APIs' token role lists, their token tests (`jwtProfile.test.js` in both apps) and the client fallback.
   - Update seeds and the README.
7. **Glocal.**
   - Heads or admins fill in and publish listings. In production, product image uploads stay paused until the image-metadata upload switch is turned on; until then, listings can use only images already indexed.
   - Then switch Glocal's readers and add the redirects. Replaced by the [2026-12-17 design](2026-12-17-community-profiles-and-glocal-netzero-only-design.md) (rollout order, step 6): Glocal's release removes the bundled catalog and reads only NetZero, after the community import.

   This can follow step 4 without waiting for steps 5 and 6.

**Rollback and restore.**

- Restoring a database backup taken before step 4 brings back accounts with `community_head`. After step 6 the APIs reject that role, so those accounts can neither sign in nor refresh. After any such restore, re-run the step 4 transfer before reopening sign-in.
- Rolling the server back past step 2 after step 4 hides the event dashboard from the transferred heads, because the old client checks only the role. Their access returns when step 2 is redeployed.

## 11. Data needed before rollout

| Item | Needed by | Status |
| --- | --- | --- |
| Which community each of the 11 current heads leads | Step 4 | Only user 20 can be inferred (it owns the tie-dye products). Must come from someone who knows these people. |
| Thai and English names, type, region and province for the 5 communities Glocal references but does not list | Step 4 | Decided 2026-12-16 by the user: named from Glocal's own product text as canonical presets 10–14; where no Thai name is known, the Thai name repeats the English one. Admins can correct them on the community management page. |
| Confirmation of the product → community mapping derived from product titles | Step 4 | Partly decided 2026-12-16: the 9 live products that Glocal already lists (12, 14–19, 31, 32) take the community Glocal's JSON gives them and get a published listing (`sql/upgrades/2026-12-16-glocal-catalog-data.sql`). Every other product stays unassigned until the draft mapping is confirmed; the doll and chilli products are unknown, and test products 43 and 44 stay unassigned and unpublished. |
| Which price wins where a Glocal dummy product matches a NetZero product at a different price | Step 7 | Decided 2026-12-16 by the user: NetZero's. Glocal lists the existing NetZero product, so its live price, stock and Thai text apply. ManeeManao, which production lacked, is a new product with price on request. |
| Whether Glocal's two event items (the TOGA trip and the Index Creative Village booth) become NetZero events, published products, or stay in Glocal's JSON | Step 7 | Decided 2026-12-16 by the user: NetZero events, marked completed because both ran in December 2025, with no organizer account (admins manage them). Glocal does not show NetZero events; showing them would be a separate feature. Community members are added later, with consent, by heads or admins. |

## 12. Verification

- **Authorization matrix tests.** For every row in section 6, test the creator, head of the same community, head of another community, plain member, admin and outsider. Run them against the services and through the routes. For image uploads, a head of another community gets `403` and no file is written.
- **Concurrency.** Two heads demoting each other at the same time leave at least one head. Moving a product while its reservations are confirmed keeps stock consistent.
- **Rules added after review.**
  - A community change unpublishes the listing in the same transaction (P13).
  - Switching Glocal display on without `memberAgreed` is rejected, and consent fields are recorded (P8).
  - Event creation without a community works while `EVENT_COMMUNITY_REQUIRED` is off and returns `400` when it is on (P9).
  - `/products/my` is unchanged for accounts that head no community (P12).
  - A head can update, cancel and delete their community's events through the routes (P3, section 6 enforcement).
  - Every reservation route gives the product's managers the creator's rights (P18).
- **Conventions.** `node tests/architecture/checkApiConventions.cjs` passes, and the route inventory matches.
- **Contracts.** Existing product, event and reservation responses only gain fields. The public Glocal catalog never contains owner fields. Unpublished listings return `404`. Prices are numbers.
- **Database.**
  - The upgrade applies to a copy of the current schema.
  - The canonical seed replays on an empty database in file order.
  - The enum removal refuses to run while any `community_head` row exists.
  - The API refuses to start when the new schema is missing.
- **Tokens and sessions.**
  - A token issued with `community_head` before step 4 keeps working until it expires. After step 6, a freshly issued token never carries it.
  - The first refresh after step 4 returns `seller`.
  - A head signed in to Glocal is asked to sign in again once after step 4; their NetZero session continues (P21).
  - A `/communities/my` response that arrives after sign-out or an account switch is ignored.
- **Glocal.**
  - The build passes.
  - Showroom, product and community pages render with NetZero available.
  - NetZero receives about two catalog calls per refresh period, however many people visit.
  - While NetZero is down, Glocal shows the last good data, then the unavailable state after 1 hour. A member who withdrew consent disappears within that hour.
  - Old links redirect.
  - Run Glocal's deployment checks.

## 13. Authentication controls

The installed general-architecture release asks a plan that touches authentication to record each applicable control, its owner and its evidence. This design changes the accepted token roles and relies on token refresh and on the client's signed-in state.

| Control | Owner | Evidence in code | What this design requires |
| --- | --- | --- | --- |
| The server identifies the user; rights come from current data | `authenticateToken`; services read memberships from the database | [Auth middleware](../../../netzero-server/src/middleware/auth.js) | Community rights only from `community_members` (D4), ignoring inactive accounts (O5). Client menus are display only. Admin still comes from the token, which can be up to 15 minutes old, as today. |
| Accepted token roles | `jwtProfile.js` in both APIs | Fixed role list in the [main](../../../netzero-server/src/security/jwtProfile.js) and [chat](../../../netzero-chat-server/src/security/jwtProfile.js) APIs | Step 6 removes `community_head` from both lists and from their token tests. The token check, optional sign-in, request admission, refresh, logout and the chat server all use these lists. Glocal accepts any role matching `^[a-z_]{1,30}$`. |
| Refresh issues the current role | `SessionService.rotate` | Locks and re-reads the account before issuing ([SessionService](../../../netzero-server/src/services/SessionService.js)) | The first refresh after step 4 returns `seller`. |
| Wait before removing the role | Rollout step 5 | Refresh tokens live at most 604,800 seconds, plus 30 seconds of clock allowance ([token profile](../../../netzero-server/src/security/jwtProfile.js)) | Wait 7 days and 30 seconds. |
| Users can sign in at every step | Glocal's renewal service | Ends the browser session when the refreshed role differs ([renewal service](../../../../glocal-project/src/server/services/renewalService.ts)) | P21: the 11 accounts sign in to Glocal once; tell them beforehand. |
| Rollback and restore | This rollout | — | Section 10, "Rollback and restore". |
| Late results after sign-out or an account switch | NetZero client auth state | The session `generation` guard in `refreshUser` ([AuthContext](../../../netzero-client/src/contexts/AuthContext.js)) | Section 8: the membership load uses the same guard. |
| Sign-in does not depend on new calls | NetZero client | — | A failed membership load never fails sign-in. |
| Private responses are not cached | Routes | `privateNoStore` | Every new private route uses it. |
| Probing for accounts | Adding members by email | — | O3. |

Not applicable, because this design does not change them: passwords, registration and reset, cookie sessions, signing keys, refresh rotation and reuse detection, logout, and SSO handoff.

## 14. Coordination with other plans

- **[Products API plan](2026-11-17-products-api-reliability-and-security.md)** (in progress). Its proposed creation roles ("seller, community head and admin") must be restated without `community_head`, using membership where community products are involved. Its public field allowlist work also covers the owner email exposed by `/api/v1/products` today. Build on that plan's current state rather than in parallel.
- **[Courses API proposal](2026-11-12-courses-api.md).** `courses.community_id` should become an `INT` foreign key to `communities.id`, exposed as the community slug.
- **Shared identity.** Only the set of role values changes. Glocal's BFF accepts any role matching `^[a-z_]{1,30}$`, so its identity contract is unchanged, but it signs a browser out when a refreshed role differs (P21). ASEM does not use `community_head`.

## 15. Left to the builder

- Exact Joi limits, index choices beyond those listed, and function names inside the files named in section 7.
- The rate limit for adding members by email, and the catalog rate budget, set after measuring.
- Glocal's exact refresh period (proposed 60 seconds) and its caching mechanism, chosen from the installed Next.js guide.
- Error message wording.
- The layout of the new NetZero pages.
