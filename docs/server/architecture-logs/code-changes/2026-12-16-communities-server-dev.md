# Communities server: development result

**Date** 2026-12-16 Asia/Bangkok
**Status** Built and tested in development on branch `communities` (not merged to `main`, not pushed). Staging and production are untouched. The NetZero client and Glocal changes follow in their own plans.
**Plan and design** [Server implementation plan](../../implementation-plans/2026-12-16-communities-server-implementation.md) · [Communities design](../../implementation-plans/2026-12-16-communities-and-glocal-products-design.md)

## What changed

| Area | Change |
| --- | --- |
| Schema | New `communities`, `community_members` (with `added_by`) and `product_glocal_listings`; `community_id` on `products` and `events`. Canonical CREATE/INSERT files `00`, `29` and `30`; the 9 Glocal communities as presets with IDs 1–9; live upgrade `sql/upgrades/2026-12-16-communities.sql`. The startup readiness check requires the new schema. |
| Rights | `CommunityAccessService` decides community rights from `community_members` rows of active accounts, read with `FOR SHARE OF cm` inside writes. Products (edit, delete, stock, uploads including the check before Multer), events (lock-first writes that confirm the checked organizer and community), event products, reservations (the seller side is anyone who manages the product; heads cannot reserve their community's products) and event participants use it. |
| Lists | `/products/my`, `/reservations`, `/reservations/my-products`, `/reservations/stats` and the new `/events/my` include what the caller manages through communities. `GET /reservations/event/:eventId` hides buyer details, including the buyer's account id, for products the viewer does not manage (O1). Both reservation lists accept `limit` (at most 100) and `offset`. |
| New API | `/api/v1/communities` (public list and slug pages with public members; `/my`; admin create and archive, and `/admin/list` showing every community with its active head count (O5); member add by email with a per-head limit, consent-recorded Glocal display, last-head guard), `/api/v1/products/:id/glocal-listing`, and the public catalog `/api/v1/glocal/products`. |
| Catalog safety | Public responses carry `Cache-Control: public, max-age=60` and use their own per-IP budget (`CATALOG_RATE_LIMIT_MAX_REQUESTS`, default 600). The catalog serializer carries no owner, address or account fields. |
| Settings | `EVENT_COMMUNITY_REQUIRED` (default `false`) and `CATALOG_RATE_LIMIT_MAX_REQUESTS` in `config/env.js`, both env examples and both Compose files. |
| Development data | Glocal's dummy JSON as development fixtures: 5 placeholder communities, 8 member accounts that cannot sign in, products 9001–9012 with their existing images, published listings, and the development community-head account as head of `hmong-nan-khun-sathan`. The development database script also loads the memberships. |

## Verification

| Check | Before (`main` 14569ab) | After |
| --- | --- | --- |
| Jest unit (`npm test --prefix netzero-server -- --runInBand`) | 157 tests, 31 suites | 258 tests, 37 suites |
| API convention check and route inventory | 130 routes | 146 routes |
| Architecture tests (`node --test tests/architecture/*.test.cjs`) | not run | 17 |
| Isolated MySQL 8.0.43 (`tests/communities/*.test.cjs`, `tests/pipeline/mysql.test.cjs`) | 10 | 43 |
| Development API smoke test with real sign-in | — | 15/15 (before the review fixes; health and public routes rechecked after) |

The isolated MySQL tests cover the rights matrix through the routes, a demotion that commits while a head's write waits (the write gets 403), two heads demoting each other at once (one succeeds and one head remains), an upload refused before any file is written, the catalog hiding archived communities and unpublished listings, buyer details hidden at events (O1), and a canonical-plus-development fixture replay. Mutation checks confirmed that removing the inactive-account filter or the shared membership lock makes the matching tests fail.

## Development database

- Upgrade check: the upgrade applied to a copy of the development schema matches the canonical CREATE files for all five affected tables.
- Backups before each change: `local-dev/backups/netzero_dev-2026-12-16-pre-communities.sql` and `…-pre-glocal-fixtures.sql`.
- Applied: the upgrade, `insert/00-communities.sql`, then `dev/insert/00`, `01`, `03`, `04`, `06` and `07`. The 12 product covers and thumbnails were copied into `netzero-server/files`.
- Result: 14 communities (3 with public members), 12 published catalog products whose image URLs all return images.
- Step 4 rehearsal: account 1003 changed from `community_head` to `seller`. Its existing access token still verified, the refresh returned role `seller`, and it manages its community's products 9004 and 9010.

## Review

A fresh whole-branch review on Opus found no critical issues and agreed with every ruling. It confirmed the five focus risks: a demotion stops a waiting write, two heads keep one head, a refused upload leaves no file, the public catalog shows no private data, and event managers see buyer details only for products they manage. Four findings were fixed in one pass, each with a test that failed first:

- The buyer's account id still appeared in redacted event reservations; it is now hidden too (O1).
- Admins had no list of archived or headless communities; `GET /communities/admin/list` adds it (O5).
- The event reservation list stopped at 50 rows; it and `/reservations/my-products` now page.
- Event-product rights read the event without a lock, a regression from the old organizer check; the event row is now read `FOR SHARE`.

Deferred minor findings:

- Concurrent admin edits of one community, and a rare `addMember` lock-order case, can deadlock and return 500.
- The two-heads test does not force the requests to overlap.
- The refused-upload test checks one folder only.
- Two tests read the sibling Glocal checkout.
- Public community reads skip the request deadline.
- The Glocal listing rule sits in ProductService.
- Managed member lists omit `isActive`.
- Reservation seller checks read the product's community without a lock during a concurrent move.

## Decisions made during the build

- When two heads demote each other at once, the loser gets 403 (it is no longer a head), not 409; one head always remains.
- An event update that clears its community is rejected while `EVENT_COMMUNITY_REQUIRED` is on.
- Glocal images and member photos that do not exist in `glocal-project/public` were left out (15 images, 5 photos).
- The production Compose file gives the catalog budget a default, so the next deploy does not need a new required variable.
- `GET /user-events/event/:eventId/users` now returns 404 for an unknown event, and its 403 message became "User does not have permission to access this event" (was "Event management access is required").

## Not verified

- Production and staging: no upgrade, deploy or data step ran there.
- The NetZero client still gates the event dashboard on the old role, so after the development rehearsal the development head sees the seller dashboard but not the event dashboard until the client plan lands. The client UI was checked by HTTP status only, not visually.
- Glocal still reads its JSON; its reader is the next plan.
- The chat server is unchanged and its suite was not rerun.
