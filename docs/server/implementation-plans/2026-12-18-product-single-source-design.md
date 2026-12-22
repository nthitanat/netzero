# One source for product facts: NetZero product holds the facts and Thai text, the Glocal listing holds the English copy

**Status:** approved 2026-12-18; released to production 2026-12-22 ([result](../architecture-logs/code-changes/2026-12-18-product-single-source.md)). Canonical cross-stack record, owned by NetZero server. Linked from the Glocal client plans index.
**Architecture:** general-architecture `277e2a31…` (persistence, contracts, transactions), [NetZero general architecture](../../GENERAL_ARCHITECTURE.md) sections 5 (database and schema changes), 6 (data contracts) and 8 (transactions).
**Touches:** NetZero database, `netzero-server`, `netzero-client`, and Glocal's dashboard and public catalog pages (`glocal-project`).

## 1. Why

Sellers type the same facts in two places today. The product form takes a Thai name, price and NetZero category. The Glocal listing takes a second category from a different list, plus the unit, materials, certifications, "price on request" and price note. A product without a listing has no unit or certifications, and the two category lists can disagree about one product.

The user decided (2026-12-18) that each fact is stored once:

- **The NetZero product** holds every fact about the item and all its Thai text.
- **The Glocal listing** holds only the English copy of that text, plus whether Glocal shows the product and whether it is pinned.
- **One category** on the product, from one combined list. NetZero shows its Thai name and Glocal shows its English name.
- **One price** on the product. An event entry's own price (`event_products.event_price`) is unchanged.

Success: a seller edits a fact once and NetZero and Glocal both show it; nothing on the public Glocal pages is lost; the live data moves over intact.

## 2. Goals, non-goals and anti-goals

**Goals**

- G1. Move the facts and Thai text from `product_glocal_listings` to `products`, and drop the Glocal category.
- G2. One combined, 7-entry category list stored as a short code (section 4).
- G3. The listing keeps `is_published`, `is_pinned` and the English text. Only admins change `is_pinned`.
- G4. Both product forms (NetZero dashboard, Glocal dashboard) and both listing editors (same two places) follow the new split.
- G5. One release moves the data, switches NetZero and Glocal and drops the old columns (section 8).

**Non-goals**

- Renaming `products.title` and `products.description` to `_th`. They keep their names and mean the Thai text.
- Changing event entries, reservations, stock or photos.
- Changing who may edit a product (unchanged rules), or who may edit the listing (still a head of the product's community or an admin; only pinning narrows).
- Translating existing English units into Thai. Products listed today have only English units, so they get no Thai unit until someone types one.

**Anti-goals** (failure even if it works)

- Any English text, unit, material, certification or price note lost in the move.
- A period in production where NetZero accepts both the old and the new listing shape. The user ruled this out: one cutover.
- The public Glocal shop showing an error page during the release minutes.
- A product's Thai and English category disagreeing.

## 3. Final shape

### 3.1 `products` (new columns in bold)

| Column | Type | Meaning |
|---|---|---|
| `title` | varchar(255) NOT NULL | Thai name (unchanged) |
| `description` | text | Thai description (unchanged) |
| `price` | decimal(10,2) NOT NULL | the one price (unchanged) |
| `category` | varchar(100) NOT NULL | **now one of the 7 codes** (section 4) |
| **`price_on_request`** | tinyint(1) NOT NULL DEFAULT 0 | hide the price; Glocal shows "price on request" and does not offer reserving |
| **`price_note_th`** | varchar(255) NULL | Thai price note |
| **`unit_th`** | varchar(100) NULL | Thai unit, e.g. "มัด 100 กรัม" |
| **`materials_th`** | text NULL | Thai materials or ingredients |
| **`certifications`** | json NULL | list of up to 20 names, each up to 100 characters |
| everything else | | unchanged (`type`, `stock_quantity`, `community_id`, `isRecommend`, owner, photo counter, dates, legacy columns) |

### 3.2 `product_glocal_listings` (after)

| Column | Type | Meaning |
|---|---|---|
| `product_id` | int PK, FK → products ON DELETE CASCADE | unchanged |
| `is_published` | tinyint(1) NOT NULL DEFAULT 0 | unchanged |
| `is_pinned` | tinyint(1) NOT NULL DEFAULT 0 | unchanged; only admins change it |
| `title_en` | varchar(255) NULL | English name |
| `description_en` | text NULL | English description |
| **`price_note_en`** | varchar(255) NULL | English price note (kept) |
| **`unit_en`** | varchar(100) NULL | English unit (was `unit`) |
| `materials_en` | text NULL | English materials (kept) |
| `created_at`, `updated_at` | | unchanged |

Dropped from the listing: `glocal_category`, `unit` (renamed to `unit_en`), `price_on_request`, `price_note_th`, `materials_th`, `certifications`.

Where an English field is empty, Glocal shows the Thai one (as today for the name and description).

## 4. The combined category list

Stored as a code in `products.category`. One list is shared by `netzero-server` (validation), `netzero-client` (Thai labels) and `glocal-project` (Thai and English labels).

| Code | Thai (NetZero) | English (Glocal) | Replaces |
|---|---|---|---|
| `fruit-vegetable` | ผักผลไม้ | Fruit and vegetables | ผักผลไม้, Glocal `vegetable`, `fruit` |
| `herb` | สมุนไพร | Herbs | Glocal `herb` |
| `food-beverage` | อาหารและเครื่องดื่ม | Food and drinks | อาหารแปรรูป, Glocal `food-beverage` |
| `textile` | ผ้าและสิ่งทอ | Textiles | Glocal `textile` |
| `utensil` | เครื่องใช้ | Utensils | เครื่องใช้ |
| `household` | ของใช้ในครัวเรือน | Household goods | ของใช้ในครัวเรือน |
| `other` | อื่นๆ | Other | อื่นๆ |

Glocal's `event` category is dropped: no listing uses it (checked against the 2026-12-18 production backup).

Order is the table's order everywhere a list is shown.

## 5. Moving the live data

From the 2026-12-18 production backup: 25 products, 10 listings (products 12, 14–19, 31, 32, 45). Product categories: ผักผลไม้ 17, เครื่องใช้ 5, อาหารแปรรูป 2, อื่นๆ 1.

**Category**

- A product with a listing takes its Glocal category: `vegetable` and `fruit` → `fruit-vegetable`; `herb`, `textile` and `food-beverage` stay. So ginger (18) becomes `herb`, and the two bags (31, 32) become `textile` instead of เครื่องใช้.
- Every other product maps from its NetZero category: ผักผลไม้ → `fruit-vegetable`, เครื่องใช้ → `utensil`, อาหารแปรรูป → `food-beverage`, ของใช้ในครัวเรือน → `household`, อื่นๆ → `other`.
- Any value outside these stops the migration before it changes anything.

**Other fields** (only products with a listing have values)

| From the listing | To |
|---|---|
| `price_on_request` | `products.price_on_request` |
| `price_note_th` | `products.price_note_th` |
| `materials_th` | `products.materials_th` |
| `certifications` | `products.certifications` |
| `unit` | `product_glocal_listings.unit_en` (every existing unit is English) |
| `title_en`, `description_en`, `price_note_en`, `materials_en` | stay |

Products without a listing get `price_on_request = 0` and empty new fields.

**Migration file:** one reviewed upgrade, `netzero-server/sql/upgrades/2026-12-18-product-single-source.sql`, in two parts run at different points of the release (section 8):

- **Part A, adding (old code keeps working):** preflight checks (expected counts; every category maps; every price-on-request listing's product has price 0; no column already exists), add the new `products` columns and `product_glocal_listings.unit_en`, make the old `product_glocal_listings.glocal_category` nullable with no default (the new code no longer writes it), copy values, map categories, then verify inside the transaction (row counts unchanged; each copied value equals its source; every `products.category` is one of the 7 codes), and commit. Old NetZero code ignores the new columns and keeps reading the old ones. The category change is the exception: old code shows the code instead of the Thai name for the few minutes until the new NetZero is live, which is acceptable.
- **Part B, removing (after the new NetZero is live):** drop the 6 old listing columns. Its preflight checks that Part A's verification still holds.

MySQL commits DDL implicitly, so each part's preflight runs before any change and its verification is a select that fails the run on mismatch; a failure after DDL is recovered from the backup (section 8).

**Seeds:** update `sql/seed/create/03-products.sql` and `30-product_glocal_listings.sql` to the final shape; update the production preset and development fixture inserts that write listings or products (`sql/seed/insert/30-product_glocal_listings.sql`, `sql/seed/dev/insert/07-product_glocal_listings.sql`, the development products fixture) to the new columns and codes. `sql/upgrades/2026-12-16-glocal-catalog-data.sql` stays as history.

## 6. NetZero server

Follows the existing route → controller → service → model layering (NetZero architecture section 4).

**Shared constants.** `utils/productCategories.js` exports the 7 codes in order. `utils/glocalCatalog.js` loses `GLOCAL_CATEGORIES`.

**Product model** (`models/Product.js`): selects, maps and writes the 5 new columns (`priceOnRequest`, `priceNoteTh`, `unitTh`, `materialsTh`, `certifications`; certifications default to `[]` on read).

**Product API** (`/api/v1/products`, create, update and every read that returns a product):

- `category` must be one of the 7 codes on create, update and as a filter. This changes the values of an existing field. It is a deliberate change made together with both clients, which is allowed by NetZero architecture section 6.
- New request and response fields, in the existing snake_case style of the product API: `price_on_request` (boolean, default false), `price_note_th` (≤255), `unit_th` (≤100), `materials_th` (≤5000), `certifications` (array ≤20 of strings ≤100). An empty text is stored as NULL.
- `/products/filter-options` returns codes. Clients show labels.
- **Price on request** (user, 2026-12-18): when `price_on_request` is true, `price` must be 0 on create and update (the validator allows 0 for any type in that case, and refuses any other value). When it is false, the existing rules apply: a free (`willing`) product may be 0, every other type must be above 0. `price` stays NOT NULL. Turning price on request off on update requires a valid price in the same request. A free (`willing`) product is never price on request: create refuses `type: 'willing'` with `price_on_request: true`, and update refuses any request whose merged result is both (400).
- **No reservations of a price-on-request product** (user, 2026-12-18): NetZero refuses a new reservation of such a product, directly or through an event entry, with 409 `CONFLICT` ("This product's price is on request; contact the seller"). The check runs in the reservation service inside its existing transaction, on the product row read in the same transaction (as the listed-price check does). Existing reservations are untouched. Adding such a product to an event keeps its own event price and is not blocked; only reserving it is.

**Listing API** (`GET` and `PUT /api/v1/products/:id/glocal-listing`):

- Body and response: `isPublished`, `isPinned`, `titleEn` (≤255), `descriptionEn` (≤5000), `priceNoteEn` (≤255), `unitEn` (≤100), `materialsEn` (≤5000). The old `category`, `unit`, `priceOnRequest`, `priceNote`, `materials` and `certifications` are refused with the validator's 400: an old client still sends them, and dropping them would let the whole-listing save clear the English unit, note and materials. Other unknown keys are dropped by the shared request validator (`validateRequest` strips unknown keys on every route).
- `PUT` replaces the listing as today, with one exception: **`isPinned` from a non-admin.** When omitted, the stored value is kept (false for a new listing). When sent and different from the stored value, the save is refused with 403 `FORBIDDEN` ("Only an admin can pin a product on Glocal"). The check runs in the service, inside the existing write transaction, after `assertCanEditGlocalListing`.
- A listing no longer needs a category, so a head can publish a product with no other listing fields.

**Public Glocal catalog** (`/api/v1/glocal/products`, list and detail): the response keeps its current shape, so a Glocal release a few minutes behind does not break:

| Field | Now comes from |
|---|---|
| `name` | `{ th: product.title, en: listing.titleEn \|\| product.title }` (unchanged) |
| `description` | as today |
| `category` | `product.category` (a code from section 4) |
| `price.amount` | `null` when `product.priceOnRequest`, else `product.price` |
| `price.note` | bilingual of `product.priceNoteTh` and `listing.priceNoteEn` |
| `unit` | `listing.unitEn \|\| product.unitTh \|\| null` (one string, as today) |
| `materials` | bilingual of `product.materialsTh` and `listing.materialsEn` |
| `certifications` | `product.certifications` |
| `reservable` | `!product.priceOnRequest` |
| `isPinned`, `featured`, `inStock`, `images`, `community` | unchanged |

The `category` filter accepts the 7 codes. `models/ProductGlocalListing.js` joins the new product columns and loses the dropped ones.

**Startup schema check** (`config/pipelineReadiness.js`): it reads `product_glocal_listings.price_on_request`, which Part B drops. It changes to read `products.price_on_request` (present after Part A), so a restart after Part B still passes.

**Unchanged:** changing a product's community still unpublishes its listing; the image pipeline, reservations and event entries are untouched.

**Tests:** model, validator, service (pin rule for head versus admin, omitted versus changed), controller contract tests for both product and listing routes, the catalog serializer, and the migration rehearsed in the development database (section 9).

## 7. Clients

### 7.1 NetZero client (`netzero-client`)

- A shared `utils/productCategories.js`, with each code and its Thai label.
- **Product form** (`components/dashboard/ProductModal`): the category picker uses the 7 codes and shows Thai labels. New fields: price on request (checkbox), price note (Thai), unit (Thai), materials (Thai), certifications (one per line, as the listing editor does today).
- **Everywhere a product's category is shown** (`ProductManagementPanel`, `market/ProductCard`, `market/ProductModal`, marketplace filters): show the Thai label for the code. An unknown value is shown as it is.
- **Price on request on NetZero:** where a price is shown, show "ราคาตามตกลง" instead, and hide the Reserve button with a line asking the buyer to contact the seller. In the product form, ticking it disables the price box and sends price 0.
- **Listing editor** (`components/dashboard/GlocalListingEditor`): published; pinned, which is shown and sent only for admins; English name; English description; English price note; English unit; English materials. The Glocal category picker is removed. The product's Thai name is shown at the top for reference.

### 7.2 Glocal (`glocal-project`)

- **Contracts** (`lib/contracts/netzeroDashboard.ts`): `PRODUCT_CATEGORIES` (7 codes) with Thai and English labels replaces `GLOCAL_CATEGORIES`; `ManagedProduct`, `ProductInput`, `GlocalListing` and `GlocalListingInput` follow sections 6 and 3.
- **BFF validators** (`server/validators/bffInput.ts`): the product input takes the new product fields with NetZero's limits, and `category` must be a code. The listing input takes only the new listing fields. `isPinned` is passed through only when present, and NetZero decides who may change it.
- **Product form** (`Dashboard/sections/SellingSection/useProductForm.ts`, `ProductFormDialog.tsx`): the 7-code category picker (Thai or English labels by page language) and the same new fields as NetZero's form; ticking price on request disables the price box and sends price 0. The BFF validator applies the same price rule as NetZero.
- **Listing dialog** (`useGlocalListing.ts`, `GlocalListingDialog.tsx`): only the listing fields of section 3.2. Pinned is shown only to admins; the dashboard already knows the signed-in role. The product's Thai name is shown read-only at the top. Labels follow NetZero's wording.
- **Public pages** (`features/ProductDetail`, `features/Showroom`, any category filter): show the category's label for the page language instead of the raw code. Everything else is unchanged because the catalog shape is unchanged.
- **Tests:** the existing unit tests for the validators, form hooks and dialogs are updated, with new cases for the pin rule display and category labels.

## 8. Release (one cutover)

The release follows the existing [NetZero deployment guide](../DOCKER-AND-DEPLOYMENT-GUIDE.md) and Glocal's port switch (the previous release stays on its old port as the way back). Each step needs the user's go-ahead at release time.

1. **Backup:** a full database dump just before step 2, kept on this Mac with the earlier backups.
2. **Migration Part A** (adding and copying; old code keeps working).
3. **NetZero release** (server and client together, through Jenkins). From here NetZero refuses the old listing shape.
4. **Glocal release** straight after, in a quiet hour. Between steps 3 and 4, saving a listing from Glocal's dashboard fails with 400, because the old Glocal still sends the old listing keys; the public shop keeps working because the catalog shape is unchanged.

Product and listing edits are paused from step 2 through step 4: between steps 2 and 3 the old NetZero still writes Thai categories and the old listing columns, and between steps 3 and 4 the old Glocal's listing saves are refused.
5. **Check:** the public catalog shows all 10 listed products with the same English text, units, materials, certifications and price notes as before (compared with a catalog capture taken in step 1), and a seller and head walk through both forms on both sites.
6. **Migration Part B** (drop the old listing columns), only after step 5 passes.

**Going back:** before Part B, the previous NetZero and Glocal releases can be switched back on. They show category codes instead of Thai names until the data is restored, so the backup is restored too. After Part B, going back means restoring the backup, which loses changes made since step 1.

## 9. Verification before release

- Each repository's full automated tests pass (NetZero server, NetZero client, Glocal, including the MySQL-backed tests).
- The migration is rehearsed in the development database, loaded from a copy of the production backup: Part A verification passes, the catalog matches the before-capture, and Part B runs clean.
- Walk-through on the development stack: create and edit a product with the new fields on both sites; a price-on-request product saves at 0 and cannot be reserved on either site; a head publishes a listing and cannot change pinned; an admin pins; the public product page shows the English copy with Thai fallbacks and the category label in both languages; price on request hides the price on Glocal and NetZero.

## 10. Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| Store the category as a **code** with labels in each site | One stored choice; Thai and English never disagree; Glocal's shop links keep codes. NetZero must map codes to Thai labels where it shows them. | **Chosen** (user, 2026-12-18) |
| Store the Thai label as the category | NetZero displays barely change; Glocal needs a translation table, and renaming a label rewrites data | Not chosen |
| NetZero accepts the old and new listing shape for a while | Safest rollout, but a second release to remove it | **Ruled out by the user**: one cutover |
| Move the English text onto the product as well | One table, but the user wants the Glocal listing to own the English copy | Not chosen (user) |
| Keep the catalog's `unit` as one string | No Glocal public-page change, and the release-minutes gap cannot break the shop. Glocal's Thai page shows the English unit when there is one, as today. | **Chosen** (designer's call) |

## 11. Decided by the designer (open to correction)

- `title` and `description` keep their names (no `_th` rename).
- The pin rule refuses a changed `isPinned` from a non-admin with 403 instead of silently ignoring it, and keeps the stored value when it is omitted.
- The new product API fields use snake_case, matching the existing product API. The listing API keeps camelCase, matching its existing contract.
- The catalog keeps its shape (section 6). `unit` is the English unit, falling back to the Thai one.
- `products.category` stays `varchar(100)`, with the 7 codes enforced by the validators and checked by the migration, instead of an ENUM, so adding a category later needs no table change.
- **Q1, answered by the user (2026-12-18):** a price-on-request product is saved at price 0, NetZero shows "ราคาตามตกลง", and neither site lets anyone reserve it (section 6).

## 12. Left to the implementation plan

Task order and splitting; exact test cases; the Thai labels of new form fields where NetZero has no existing wording; the before-and-after catalog capture script; the exact Jenkins and Glocal release commands (from the deployment guides).
