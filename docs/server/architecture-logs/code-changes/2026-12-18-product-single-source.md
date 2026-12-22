# One source for product facts

**Date** 2026-12-18 to 2026-12-22 Asia/Bangkok
**Status** Built on branch `product-single-source` in NetZero and Glocal, merged to each `main` and pushed (NetZero `aec51d1`, Glocal `fb447f7`). Released to production on 2026-12-22 ([Production release](#production-release)).

**Plan and design**
- [Design](../../implementation-plans/2026-12-18-product-single-source-design.md): final shape, category list, data move, APIs and release order.
- [Implementation plan](../../implementation-plans/2026-12-18-product-single-source-implementation.md).

This is the one record for NetZero and Glocal. Commits: NetZero `ca54007..aec51d1`, Glocal `8ac4910..fb447f7`.

## Outcome

| Part | Result |
| --- | --- |
| NetZero product | Holds every fact about the item and its Thai text: `title`, `description`, `price`, `category`, `price_on_request`, `price_note_th`, `unit_th`, `materials_th`, `certifications`. |
| Glocal listing | Holds `is_published`, `is_pinned` and the English copy: `title_en`, `description_en`, `price_note_en`, `unit_en`, `materials_en`. |
| Categories | One list of 7 codes on the product: `fruit-vegetable`, `herb`, `food-beverage`, `textile`, `utensil`, `household`, `other`. NetZero shows Thai labels, Glocal shows Thai or English. |
| Pin rule | Only an admin changes `isPinned`. A non-admin who sends a changed value gets 403; an omitted value keeps the stored one. A head can still publish. |
| Price on request | `price` must be 0, and a new reservation is refused (409). A free (`willing`) product cannot be price on request. NetZero, its LIFF Reserve page and the LINE assistant offer no reservation for it. |
| Old listing keys | `category`, `unit`, `priceOnRequest`, `priceNote`, `materials` and `certifications` in a listing save are refused with 400. Other unknown keys are dropped. |

Database upgrade: [Part A](../../../../netzero-server/sql/upgrades/2026-12-18-product-single-source-a.sql) adds and copies, [Part B](../../../../netzero-server/sql/upgrades/2026-12-18-product-single-source-b.sql) drops the six old listing columns. The design names one file in two parts; it was built as these two.

## Decisions made during the build

| Decision | Reason |
| --- | --- |
| The product list `category` **filter** stays a free string; an unknown value returns 200 and an empty list. Writes still validate. This differs from design section 6. | Old saved NetZero URLs must not return 400. |
| On update, the merged product must have price 0 if price on request; turning it off needs a price above 0 unless the type is `willing`. | Design section 6: a valid price comes in the same request. |
| `willing` and price on request are mutually exclusive in both forms, the Glocal BFF and NetZero. | A free item priced on request has no meaning. |
| The price rule runs only when an update sends `price`, `price_on_request` or `type`. | Matches how the rule was added; see the open item on old rows. |
| Legacy listing keys are refused, not stripped. | A save replaces the whole listing, so an old client would silently erase the English unit, note and materials. |
| Part A makes `glocal_category` nullable. | The new code no longer writes it, and every listing save failed between Part A and Part B. |
| Part A refuses to run if a price-on-request listing's product has a non-zero price. | Stops before any change instead of creating a row that breaks the price rule. |
| Edits are paused from Part A until the Glocal release is live; NetZero and Glocal release together. | Old NetZero still writes old values; old Glocal listing saves get 400, and its `isPinned` on every save gets 403 for heads once an admin has pinned. |
| The NetZero version that carries the LINE assistant also needs Part A first, or it stops at startup. | Startup schema check; see the [deployment guide](../../DOCKER-AND-DEPLOYMENT-GUIDE.md#line-product-assistant). |
| Adding a price-on-request product to an event is allowed; only reserving it is refused. The event dialog prefills price 0. | An event entry has its own price set by the seller. |
| The reservation check reads the product row in the same transaction, without an added lock. | Same as the listed-price check; only a simultaneous toggle could race. |
| `ManagedProduct.category` in Glocal is a plain string, narrowed at the form. | A stored non-code value must not break the edit form. |
| The preset seed follows production after Part A (product 18 `herb`, 31 and 32 `textile`). | The preset mirrors production; duplicate older rows in the dev fixture lose to it. |

## Verification

**Automated, at NetZero `aec51d1` and Glocal `fb447f7`**

| Kind | Result |
| --- | --- |
| NetZero server (Jest) | 1,250 pass |
| NetZero client (Jest) | 413 pass |
| Products and communities on MySQL | 265 pass |
| API conventions check | clean |
| Glocal tests | 480 pass; 16 federation MySQL tests skipped |
| Glocal typecheck | clean |

The full root `node --test` set, including sign-in on MySQL, last ran at NetZero `4bc2c08`: 496 pass, 0 fail, 1 skipped.

**Migration rehearsal** (2026-12-18, scratch MySQL 8.0.43 loaded from a production backup; production runs 8.4.5): 25 products and 10 listings. Part A and Part B passed their checks and startup readiness passed. Against the old catalog, only `category` changed after Part A (products 12, 14, 15, 16 and 19 from `vegetable`, 17 from `fruit`, to `fruit-vegetable`). Listing saves worked on the Part A schema, and a legacy key got 400. No unlisted product with a community existed to test a new listing on.

**Development database:** migrated; 35 products and 10 listings, values identical.

**Walk-throughs on the development stack (2026-12-22)**
- At NetZero `807beb6`, Glocal `cd9eb8e`: all six checklist items passed (both forms as seller, head and admin; price on request; head publishes without pinning; admin pins; public page in both languages; price hidden). It found the problems fixed below.
- At `aec51d1` / `fb447f7`: all five fix checks passed. Test data was removed after both runs.

**Not run live:** the LINE (LIFF) Reserve page, which needs a LINE order ticket, and reserving through an event entry. Both were covered by code reading; the event path uses the same service check.

## Fixes after the walk-through

| Problem | Fix |
| --- | --- |
| An admin's managed-product list held only owned or headed products, so there was no screen to pin someone else's. | NetZero `aec51d1`: the list holds every product for an admin. Admins therefore also see edit and delete on all of them; the API already allowed both. |
| The Glocal editor squeezed the NetZero product form (16 px visible on a 390 px phone). | NetZero `aec51d1`: form and editor scroll together, and the dialog fits phones. |
| Glocal's product page never said "price on request", and its selling list showed ฿0.00. | Glocal `fb447f7`: both say ราคาตามตกลง / Price on request; the page shows the price note under it. |

## Open items

- A newly published listing's Glocal page can return 404 for a few minutes (cache).
- The site menu overlaps the top of the NetZero edit dialog; buttons stay reachable.
- Glocal's product page omits the price note when there is a price.
- A `willing` + price-on-request row created before the rule would be corrected only when its price, type or price on request is edited.
- The LIFF Reserve page recognises the price-on-request refusal by its exact English text; a wording change would drop its Reload button.
- Design section 8: an inserted paragraph breaks the numbered list.
- Code: `parseCertifications` is duplicated in `ReservationStock`; the NetZero client has no certification limits (the server returns 400); `ProductCard` mixes `product` and `productWithImages`.
- Glocal code: a type-narrowing guard lacks a comment; limits fall back to `TITLE_MAX`; duplicate certifications are not handled; an unused `.Row` class.
- Test gaps, NetZero: filter options (weak); route limits other than `unitEn`; price-on-request versus own-product order for a head; unticking price on request, hidden Reserve button and `formatProductPrice`; admin-only pin checkbox render.
- Test gaps, Glocal: legacy non-code category edit, request actually sent in the limits test, hidden-pin save and dirty state, admin keeping the stored pin, Showroom badge, loose span selector.
- Test upkeep: duplicated `describeTables` helper, order-dependent subtests, a stray `unit` stub key, `view_click` declared after use; `communityRoutes.test.js` can hit a 5 s timeout on a Mac under parallel Jest.
- Seen once or not traced in the first walk-through: one Glocal login took 22 s and failed with 409 `ATTEMPT_SUPERSEDED`; the product survey showed `NETWORK_ERROR` after a NetZero create; Glocal capitalises "Food And Drinks".

## Production release

Released on 2026-12-22, 13:29 to 13:49 Asia/Bangkok, in the order of design section 8. MySQL 8.4.5 held 26 products and 11 listings.

| Step | Result |
| --- | --- |
| Backup | Full dumps before Part A, before Part B and after Part B, on the maintainer's Mac in `NetZero-production-backups/2026-12-22-before-product-single-source/` with `SHA256SUMS`. Each restored into a scratch MySQL 8.4.5. |
| Rehearsal | Part A and Part B ran clean on the restored backup before production was changed. |
| Part A | 13:29. Every check passed; the old API kept answering 200. |
| NetZero | `aec51d1` through the host runner's `deploy-all`, from `ca54007`. API healthy, no settings changed. |
| Glocal | `fb447f7` promoted from loopback port 5094 to 5095 at 13:31. The promotion checks passed. |
| Form check | Seller and admin used the forms on both sites with test accounts and one temporary unpublished product, since deleted. No test account heads a community, so the head's view was not checked in production. |
| Part B | 13:48, after a new backup and comparison. The six old listing columns are gone. |

**Compared with the backup, after Part B:** every product and listing value matches, column by column, apart from the planned category codes. Of the other 50 tables, only sign-in tables differ (`auth_admission`, `auth_operations`, `auth_sessions`, `refresh_tokens`) and, in `users`, only `lastLogin` and `updatedAt` of the three test accounts. The public catalog's only change is the category code on 7 of 11 listings.

**Going back** now means restoring `database-before-part-b.sql` or the first backup together with the earlier releases: NetZero images `netzero-rollback/*:ca54007` on the host, the previous website build under `.netzero-releases/20261222T062949Z-3750775`, and Glocal on port 5094. Changes made since the backup would be lost.

**Found during the release**
- The LINE assistant was already on in production (`LINE_ASSISTANT_ENABLED=true`, tables applied) before this release and still is, although the 2026-12-18 LINE record says it is off. `/netzero/liff/` returns 404, before and after, because the host nginx configuration for it is not installed.
- The general API limit of 100 requests per address per 15 minutes was used up by one person's check of the forms. People who share an address share the limit.
