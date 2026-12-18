# One source for product facts — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move every product fact and its Thai text onto the NetZero product, keep only the English copy, published and pinned on the Glocal listing, and replace the two category lists with one 7-code list. Both NetZero and Glocal switch over in one release.

**Architecture:** NetZero owns the data. A two-part SQL upgrade adds and copies (Part A), then drops (Part B). `netzero-server` follows its route → controller → service → model layers. The product API gains snake_case fields, the listing API shrinks (camelCase), and the public Glocal catalog keeps its response shape. `netzero-client` and Glocal's dashboard change their forms; Glocal's public pages only gain category labels.

**Tech Stack:** Node.js/Express, Joi, mysql2, MySQL 8 (NetZero server, Jest and `node:test` with an isolated `mysqld`); React with CRA/Jest (`netzero-client`); Next.js/TypeScript with `node:test` and jsdom (`glocal-project`).

**Spec:** [2026-12-18-product-single-source-design.md](2026-12-18-product-single-source-design.md). Read it before any task; section numbers below refer to it.

## Global Constraints

- Architecture: general-architecture `277e2a31…`; NetZero [GENERAL_ARCHITECTURE.md](../../GENERAL_ARCHITECTURE.md) sections 5–8; Glocal's `AGENTS.md` and `docs/GENERAL_ARCHITECTURE.md` for Glocal tasks.
- Category codes, in this order everywhere: `fruit-vegetable`, `herb`, `food-beverage`, `textile`, `utensil`, `household`, `other`. Thai labels: ผักผลไม้, สมุนไพร, อาหารและเครื่องดื่ม, ผ้าและสิ่งทอ, เครื่องใช้, ของใช้ในครัวเรือน, อื่นๆ. English labels: Fruit and vegetables, Herbs, Food and drinks, Textiles, Utensils, Household goods, Other.
- Limits: `price_note_th` and `priceNoteEn` ≤255; `unit_th` and `unitEn` ≤100; `materials_th` and `materialsEn` ≤5000; `titleEn` ≤255; `descriptionEn` ≤5000; `certifications` ≤20 items of 1–100 characters after trimming. Empty text is stored as NULL.
- Price rule: when `price_on_request` is true, `price` must be 0; otherwise `willing` may be 0 and every other type must be above 0 (on create; update keeps today's rules plus the price-on-request rule).
- Pin rule: a non-admin who omits `isPinned` keeps the stored value (false for a new listing); a non-admin who sends a different value gets 403 `FORBIDDEN`, "Only an admin can pin a product on Glocal".
- Reservation of a price-on-request product: 409 `CONFLICT`, "This product's price is on request; contact the seller".
- Public catalog response keys are unchanged (spec section 6 table).
- Work on branch `product-single-source` in worktrees `.worktrees/netzero-product-single-source` and `.worktrees/glocal-product-single-source` (workspace root). Merge to `main` only after the full suites pass, then remove the worktrees.
- Do not commit, stash or revert the other person's uncommitted edits in either main checkout (`docs/*/implementation-plans/CURRENT.md`, `2026-11-12-courses-api.md` and untracked plan files). Commit by path.
- No production step without the user's go-ahead at that moment (Task 12).
- Subagents: haiku or sonnet for mechanical tasks (seed rewrites, label maps, record updates); opus for the migration, server rules and the release.

## Review Focus

1. **A listed product's English text, units, materials, certifications or price notes change during the move.** Expect byte-for-byte equality between the catalog before and after. Pinned in Task 1 (`copies every listing value`) and Task 11 (catalog capture diff).
2. **An existing product's category is not one of the 7 codes after Part A** (for example a typo or a category added in production since the backup). Expect Part A to stop before any change. Pinned in Task 1 (`stops on an unknown category`).
3. **A head edits a listing that an admin pinned.** Expect it to stay pinned, because the head's form never sends `isPinned`. Pinned in Task 3 (`head save without isPinned keeps the pin`) and Task 9 (`a head's save does not send isPinned`).
4. **A product switched off price on request on update without a new price** (stored price 0, type market). Expect 400, not a market product at 0. Pinned in Task 2 (`turning price on request off needs a price above 0`).
5. **Old category strings in a NetZero URL or a saved filter** (`?category=ผักผลไม้`). Expect an empty result with 200, not a 500; the validator refuses it with 400 only on writes. Pinned in Task 2 (`an unknown category filter returns no products`).

---

## File map

| Repository | File | Responsibility |
|---|---|---|
| netzero-server | `sql/upgrades/2026-12-18-product-single-source-a.sql`, `-b.sql` | Part A add and copy, Part B drop |
| netzero-server | `sql/seed/create/03-products.sql`, `30-product_glocal_listings.sql`; `sql/seed/insert/03-products.sql`; `sql/seed/dev/insert/03-products.sql`, `07-product_glocal_listings.sql` | canonical final shape and codes |
| netzero-project | `tests/products/single-source-schema.test.cjs`, `tests/products/fixtures/pre-single-source.sql` | migration and canonical-shape test |
| netzero-server | `src/utils/productCategories.js` | the 7 codes |
| netzero-server | `src/models/Product.js`, `src/models/ReservationStock.js`, `src/validators/productValidator.js`, `src/controllers/ProductController.js` | product fields and price rule |
| netzero-server | `src/models/ProductGlocalListing.js`, `src/controllers/productSerializer.js`, `src/controllers/GlocalProductController.js`, `src/services/ProductService.js`, `src/utils/glocalCatalog.js`, `src/config/pipelineReadiness.js`, the Glocal catalog query validator | listing, pin rule, catalog |
| netzero-server | `src/services/ReservationService.js` | price-on-request guard |
| netzero-client | `src/utils/productCategories.js` (+ test) | codes and Thai labels |
| netzero-client | `components/dashboard/ProductModal/*`, `ProductManagementPanel`, `market/ProductCard`, `market/ProductModal`, `market/FilterContainer/*` | product form and category and price display |
| netzero-client | `components/dashboard/GlocalListingEditor/*` | listing editor |
| glocal-project | `src/lib/contracts/productCategories.ts`, `src/lib/contracts/netzeroDashboard.ts`, `src/server/validators/bffInput.ts` | contracts and BFF checks |
| glocal-project | `SellingSection/useProductForm.ts`, `ProductFormDialog.tsx` | product form |
| glocal-project | `SellingSection/useGlocalListing.ts`, `GlocalListingDialog.tsx` | listing dialog |
| glocal-project | `src/features/ProductDetail/ProductDetail.tsx`, `src/features/Showroom/Showroom.tsx` | category labels |

---

### Task 1: Migration (Part A and Part B), canonical schema and seeds

**Files:**
- Create: `netzero-server/sql/upgrades/2026-12-18-product-single-source-a.sql`, `netzero-server/sql/upgrades/2026-12-18-product-single-source-b.sql`
- Create: `tests/products/fixtures/pre-single-source.sql` (the two tables' CREATE as at `c77820a`, plus 4 products and 2 listings covering: a listed `ผักผลไม้` with Glocal `herb`, an unlisted `เครื่องใช้`, an unlisted `อาหารแปรรูป`, a listed product with every listing field filled)
- Create: `tests/products/single-source-schema.test.cjs`
- Modify: `sql/seed/create/03-products.sql`, `sql/seed/create/30-product_glocal_listings.sql`, `sql/seed/insert/03-products.sql`, `sql/seed/dev/insert/03-products.sql`, `sql/seed/dev/insert/07-product_glocal_listings.sql`

**Interfaces:**
- Produces: the columns of spec section 3 (`products.price_on_request`, `price_note_th`, `unit_th`, `materials_th`, `certifications`; `product_glocal_listings.unit_en`, and Part B leaves exactly `product_id, is_published, is_pinned, title_en, description_en, price_note_en, unit_en, materials_en, created_at, updated_at`).

- [ ] **Step 1: Write the failing test** `tests/products/single-source-schema.test.cjs`, modelled on `tests/courses/schema.test.cjs` (same `startDatabase`, skip without `NETZERO_TEST_MYSQLD`). Subtests:
  - `canonical files create the final shape`: after `applyCanonicalSchema`, `information_schema.COLUMNS` for both tables equals the spec section 3 column lists (names, types, nullability, defaults).
  - `copies every listing value`: load the fixture, run Part A, then assert for the fully filled listed product: `products.price_on_request = 1`, `price_note_th`, `materials_th` and `certifications` equal the fixture's listing values, `product_glocal_listings.unit_en` equals the old `unit`, and `title_en`, `description_en`, `price_note_en` and `materials_en` are unchanged.
  - `maps categories`: listed `ผักผลไม้`+`herb` → `herb`; unlisted `เครื่องใช้` → `utensil`; unlisted `อาหารแปรรูป` → `food-beverage`.
  - `stops on an unknown category`: insert a product with category `ของเล่น`, then run Part A and expect a rejection, with `SHOW COLUMNS FROM products LIKE 'price_on_request'` returning 0 rows.
  - `Part B leaves the final shape`: after A then B, the column lists equal those of the canonical subtest.
  - `upgraded equals canonical`: `describeTables` on both tables is the same for the upgraded database and the canonical one, ignoring column order.
- [ ] **Step 2: Run it to see it fail.** `NETZERO_TEST_MYSQLD=$(which mysqld) node --test tests/products/single-source-schema.test.cjs`. Expected: FAIL, because the files are missing.
- [ ] **Step 3: Write Part A.** Order: preflight checks using the `SELECT IF(…, 1, (SELECT 1 UNION SELECT 2))` pattern from `2026-12-16-glocal-catalog-data.sql` (new columns absent; every `products.category` is in the 5 Thai values, or its product has a listing whose `glocal_category` is in `vegetable, fruit, herb, textile, food-beverage`); `ALTER TABLE products ADD …` (after `community_id`); `ALTER TABLE product_glocal_listings ADD unit_en varchar(100) NULL AFTER price_note_en`; then `START TRANSACTION`, the copy `UPDATE … JOIN`, the category `UPDATE` (listed first, then unlisted by the spec section 5 map), the verification selects, then `COMMIT`. Header comment: purpose, rollout order (spec section 8), "take and verify a backup first".
- [ ] **Step 4: Write Part B.** Preflight: every `products.category` is one of the 7 codes and `products.price_on_request` exists. Then `ALTER TABLE product_glocal_listings DROP COLUMN glocal_category, DROP COLUMN unit, DROP COLUMN price_on_request, DROP COLUMN price_note_th, DROP COLUMN materials_th, DROP COLUMN certifications`. Keep `idx_product_glocal_listings_published`.
- [ ] **Step 5: Update the canonical files** to the final shape. The two `03-products.sql` insert files use codes by the spec section 5 map. The dev fixture for listed products takes their Glocal category, and `07-product_glocal_listings.sql` moves `unit` to `unit_en` and moves the Thai and shared fields into the dev products insert.
- [ ] **Step 6: Run the test.** Same command. Expected: every subtest PASS.
- [ ] **Step 7: Commit.** `git add -- netzero-server/sql tests/products && git commit -m "Add the product single-source schema upgrade and canonical shape"`

### Task 2: Product API fields, category codes and the price rule

**Files:**
- Create: `netzero-server/src/utils/productCategories.js`
- Modify: `src/models/Product.js`, `src/models/ReservationStock.js` (select the 5 new columns in `findProductById`), `src/validators/productValidator.js`, `src/controllers/ProductController.js`
- Test: `src/routes/productRoutes.test.js`, `src/services/ProductService.test.js`

**Interfaces:**
- Produces: `PRODUCT_CATEGORIES` (frozen array of the 7 codes, in order) from `utils/productCategories.js`. The domain product gains `priceOnRequest: boolean`, `priceNoteTh: string|null`, `unitTh: string|null`, `materialsTh: string|null`, `certifications: string[]`. `Product.UPDATE_COLUMNS` maps them to `price_on_request`, `price_note_th`, `unit_th`, `materials_th`, `certifications` (JSON-stringified on write). API fields: `price_on_request`, `price_note_th`, `unit_th`, `materials_th`, `certifications`.

- [ ] **Step 1: Write the failing tests** in `productRoutes.test.js`:
  - `create accepts the new fields and returns them` (body with `category: 'herb'`, `price_on_request: true`, `price: 0`, `type: 'market'`, `price_note_th: 'สอบถาม'`, `unit_th: 'กิโลกรัม'`, `materials_th: 'ขิง'`, `certifications: [' Organic Thailand ']`). Expect 201 and a response carrying the same values, with certifications trimmed.
  - `create refuses a category outside the 7 codes` (`'ผักผลไม้'`). Expect 400.
  - `price on request needs price 0` (`price_on_request: true, price: 50`). Expect 400.
  - `turning price on request off needs a price above 0` (update `{ price_on_request: false }` on a stored market product at 0). Expect 400 from the service, `VALIDATION`.
  - `an unknown category filter returns no products` (`GET /products?category=ผักผลไม้`). Expect 200 with an empty list. The filter validator stays a free string.
  - `filter-options returns codes`.
- [ ] **Step 2: Run them to see them fail.** `cd netzero-server && npx jest src/routes/productRoutes.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** In the Joi `productFields`, `category` becomes `Joi.string().valid(...PRODUCT_CATEGORIES)`. Add the 5 fields with the Global Constraints limits (`optionalText` style, `certifications` as in today's listing validator). In `createProductBody`, `price` takes `Joi.when('price_on_request', { is: true, then: Joi.number().valid(0).required() })` ahead of the existing `type` rule. The service's update checks the price rule against the merged stored and new values, inside the existing transaction. Add the fields to `mapProductInput` and `serializeProduct` (`certifications` defaults to `[]`), and to `PRODUCT_COLUMNS`, `mapProduct`, `insert` and `UPDATE_COLUMNS`.
- [ ] **Step 4: Run the tests.** `npx jest src/routes/productRoutes.test.js src/services/ProductService.test.js`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Products carry price on request, Thai notes, unit, materials, certifications and a category code" -- <files>`

### Task 3: Listing API, pin rule, public catalog and startup check

**Files:**
- Modify: `src/models/ProductGlocalListing.js`, `src/controllers/productSerializer.js`, `src/controllers/ProductController.js` (`mapGlocalListingInput`), `src/validators/productValidator.js` (`glocalListingBody`), `src/services/ProductService.js` (`saveProductGlocalListing`), `src/controllers/GlocalProductController.js`, `src/utils/glocalCatalog.js` (remove `GLOCAL_CATEGORIES`), the Glocal catalog query validator (its `category` takes `PRODUCT_CATEGORIES`), `src/config/pipelineReadiness.js`
- Test: `src/routes/productRoutes.test.js`, `src/services/ProductService.test.js`, `src/services/GlocalProductService.test.js`, `src/routes/glocalProductRoutes.test.js`

**Interfaces:**
- Consumes: Task 2's product fields and `PRODUCT_CATEGORIES`.
- Produces: the listing API body and response `{ productId, isPublished, isPinned, titleEn, descriptionEn, priceNoteEn, unitEn, materialsEn }`. The domain listing `{ productId, isPublished, isPinned, titleEn, descriptionEn, priceNoteEn, unitEn, materialsEn, createdAt, updatedAt }`. `ProductGlocalListing.upsert({ productId, listing })` writes exactly those columns. The catalog row's `product` gains the Task 2 fields plus `category`.

- [ ] **Step 1: Write the failing tests.**
  - Service: `head save without isPinned keeps the pin` (stored `isPinned: true`; head saves `{ isPublished: true, titleEn: 'X' }`; upsert receives `isPinned: true`).
  - Service: `head changing isPinned is refused` (stored false; head sends true). Expect `FORBIDDEN` with the Global Constraints message.
  - Service: `admin can pin`.
  - Route: `listing save stores only listing fields` (a body that also has `category` and `certifications`). The response has none of them.
  - Catalog serializer, in `glocalProductRoutes.test.js`: `catalog reads facts from the product`. A product with `priceOnRequest: true`, `priceNoteTh: 'ก'`, `unitTh: 'มัด'` and `category: 'herb'`, and a listing with `priceNoteEn: 'a'` and `unitEn: null`, gives `price.amount === null`, `price.note` `{ th: 'ก', en: 'a' }`, `unit === 'มัด'`, `category === 'herb'` and `reservable === false`. The same product with `unitEn: '100g'` gives `unit === '100g'`.
  - Catalog: `category filter accepts a code and refuses vegetable`. Expect 200 for `herb` and 400 for `vegetable`.
- [ ] **Step 2: Run them to see them fail.** `npx jest src/services/ProductService.test.js src/routes/glocalProductRoutes.test.js src/routes/productRoutes.test.js src/services/GlocalProductService.test.js`.
- [ ] **Step 3: Implement.** `glocalListingBody` becomes: `isPublished` (default false), `isPinned` (optional, no default), and the 5 texts. In the service, after `assertCanEditGlocalListing`, read the stored listing: when `actor.role !== 'admin'`, if `listing.isPinned` is undefined use the stored value (false when none); if it differs from the stored value, throw `FORBIDDEN`. For admins, an undefined `isPinned` keeps the stored value. `CATALOG_SELECT` joins `p.category, p.price_on_request, p.price_note_th, p.unit_th, p.materials_th, p.certifications`, and `findPublished` filters on `p.category`. The serializer follows the spec section 6 table. `pipelineReadiness` reads `SELECT price_on_request FROM products LIMIT 0`.
- [ ] **Step 4: Run the tests.** Same command, plus `npx jest` for the whole server. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 4: No reservations of a price-on-request product

**Files:** Modify `src/services/ReservationService.js`. Test: `src/services/ReservationService.test.js`.

**Interfaces:** Consumes `product.priceOnRequest` from `ReservationStock.findProductById` (Task 2).

- [ ] **Step 1: Write the failing test** `refuses to reserve a price-on-request product`. The mocked `ReservationStock.findProductById` returns `{ …, priceOnRequest: true }`. `createReservation` rejects with code `CONFLICT` and the Global Constraints message, and `Reservation.insert` is not called. Add `event delivery is refused too` with `optionOfDelivery: 'event'`.
- [ ] **Step 2: Run it to see it fail.** `npx jest src/services/ReservationService.test.js`.
- [ ] **Step 3: Implement** the check right after the not-found check in `createReservation`, before the own-product check.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 5: NetZero client — categories, product form and price-on-request display

**Files:**
- Create: `netzero-client/src/utils/productCategories.js`, `productCategories.test.js`
- Modify: `components/dashboard/ProductModal/ProductModal.jsx`, `ProductModalHandler.js` (and its state hook); `components/dashboard/ProductManagementPanel/ProductManagementPanel.jsx`; `components/market/ProductCard/ProductCard.jsx`; `components/market/ProductModal/ProductModal.jsx`; `components/market/FilterContainer/*`

**Interfaces:**
- Produces: `PRODUCT_CATEGORIES` (array of `{ value, label }` in order, Thai labels) and `categoryLabel(code: string): string` (an unknown code is returned as it is).

- [ ] **Step 1: Write the failing test** `productCategories.test.js`: there are 7 entries in the Global Constraints order; `categoryLabel('herb') === 'สมุนไพร'`; `categoryLabel('ผักผลไม้') === 'ผักผลไม้'`.
- [ ] **Step 2: Run it to see it fail.** `cd netzero-client && CI=true npx react-scripts test --watchAll=false src/utils/productCategories.test.js`.
- [ ] **Step 3: Implement the util**, then the form:
  - The category `<select>` takes its options from `PRODUCT_CATEGORIES`.
  - New fields: ราคาตามตกลง (checkbox `price_on_request`; when ticked, the price input is disabled and set to `"0"`); หมายเหตุราคา (`price_note_th`); หน่วย (`unit_th`, replacing today's `unit` key in the payload); วัตถุดิบ (`materials_th`, textarea); มาตรฐานรับรอง (บรรทัดละหนึ่งรายการ) (`certifications`, textarea split into lines).
  - The handler's price check skips when `price_on_request` is ticked, and the payload sends the new keys.
  - Every displayed category uses `categoryLabel`.
  - Where `productsService.formatPrice(price)` is shown, show `ราคาตามตกลง` when `price_on_request`.
  - `ProductCard` and the market `ProductModal` hide the Reserve action when `price_on_request` and show `สอบถามราคากับผู้ขาย`.
- [ ] **Step 4: Run the client tests.** `CI=true npx react-scripts test --watchAll=false`. Expected: PASS. Then `npm run build`. Expected: compiles.
- [ ] **Step 5: Commit.**

### Task 6: NetZero client — listing editor

**Files:** Modify `components/dashboard/GlocalListingEditor/glocalListingForm.js`, `useGlocalListingEditor.js`, `GlocalListingEditor.jsx`, and their tests.

**Interfaces:**
- Consumes: Task 3's listing API.
- Produces: `toListingForm(listing)` → `{ isPublished, isPinned, titleEn, descriptionEn, priceNoteEn, unitEn, materialsEn }`. `toListingPayload(form, { isAdmin })` → the listing body, with `isPinned` included only when `isAdmin`. `GLOCAL_CATEGORIES` is removed.

- [ ] **Step 1: Write the failing tests** in `glocalListingForm.test.js`: `payload has only listing fields`; `payload omits isPinned for a non-admin`; `payload includes isPinned for an admin`; `empty text becomes null`. Delete the category and certification tests.
- [ ] **Step 2: Run them to see them fail.** `CI=true npx react-scripts test --watchAll=false src/components/dashboard/GlocalListingEditor`.
- [ ] **Step 3: Implement.** The editor shows the product's Thai name (read-only) at the top. Fields, with NetZero's wording: เผยแพร่บน Glocal; ปักหมุด, shown only for admins (from the auth context role); ชื่อสินค้า (อังกฤษ); รายละเอียด (อังกฤษ); หมายเหตุราคา (อังกฤษ); หน่วย (อังกฤษ); วัตถุดิบ (อังกฤษ). The category select and the Thai fields are removed.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 7: Glocal — contracts, category list and BFF validators

**Files:**
- Create: `glocal-project/src/lib/contracts/productCategories.ts`
- Modify: `src/lib/contracts/netzeroDashboard.ts`, `src/server/validators/bffInput.ts`
- Test: `tests/server/selling-routes.test.cjs`

**Interfaces:**
- Produces: `PRODUCT_CATEGORIES` (`readonly ProductCategory[]` in order), `type ProductCategory`, `categoryLabel(code: string, language: 'th' | 'en'): string` (unknown → code). `ProductInput` and `ManagedProduct` gain `category: ProductCategory` and `price_on_request?: boolean`, `price_note_th?: string | null`, `unit_th?: string | null`, `materials_th?: string | null`, `certifications?: string[]` (always present on `ManagedProduct`). `GlocalListingInput = { isPublished: boolean; isPinned?: boolean; titleEn; descriptionEn; priceNoteEn; unitEn; materialsEn: string | null }`. `GlocalListing = Required<GlocalListingInput> & { productId: number }`. `GLOCAL_CATEGORIES` and `GlocalCategory` are removed.

- [ ] **Step 1: Write the failing tests** in `selling-routes.test.cjs`:
  - `product input takes the new fields and a category code`;
  - `product input refuses ผักผลไม้ as a category`;
  - `price on request needs price 0`;
  - `listing input passes isPinned only when present`;
  - `listing input refuses the old fields` (a body with `category` gets `INVALID_REQUEST`, because the BFF's `object()` allowlist refuses unknown keys).
- [ ] **Step 2: Run them to see them fail.** `cd glocal-project && node --test tests/server/selling-routes.test.cjs`.
- [ ] **Step 3: Implement.** `productFields` adds the 5 keys. Use the Global Constraints limits and the price rule (create: `price_on_request` true needs 0; otherwise today's rule). `listingFields` becomes the 7 listing keys. Every key except `isPinned` is required, and `isPinned`, when present, must be a boolean.
- [ ] **Step 4: Run the tests.** `npm test && npm run typecheck`. Expected: the new tests PASS. Typecheck errors in the dialog and form files are expected until Tasks 8–10, so note them; the task's own files compile.
- [ ] **Step 5: Commit.**

### Task 8: Glocal — product form

**Files:** Modify `SellingSection/useProductForm.ts`, `ProductFormDialog.tsx`. Test: `tests/client/product-form.test.cjs`.

**Interfaces:** Consumes Task 7's `PRODUCT_CATEGORIES`, `categoryLabel` and `ProductInput`. `ProductFormValues` gains `priceOnRequest: boolean`, `priceNoteTh`, `unitTh`, `materialsTh: string` and `certifications: string` (one per line). `PRODUCT_CATEGORIES` in `useProductForm.ts` is removed (import Task 7's).

- [ ] **Step 1: Write the failing tests:**
  - `category picker offers the 7 categories in the page language`;
  - `price on request disables price and sends 0` (the body has `price: 0, price_on_request: true`);
  - `new fields are sent trimmed, with empty as null, and certifications as lines`;
  - `an edited product loads its new fields`.
- [ ] **Step 2: Run them to see them fail.** `node --test tests/client/product-form.test.cjs`.
- [ ] **Step 3: Implement.** Labels (th / en): ราคาตามตกลง / Price on request; หมายเหตุราคา / Price note; หน่วย / Unit; วัตถุดิบ / Materials; มาตรฐานรับรอง (บรรทัดละหนึ่งรายการ) / Certifications (one per line). `checkProduct` follows the price rule and the limits, and builds the body with the new keys.
- [ ] **Step 4: Run the tests.** `node --test tests/client/product-form.test.cjs tests/client/products-tab.test.cjs`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 9: Glocal — listing dialog

**Files:** Modify `SellingSection/useGlocalListing.ts`, `GlocalListingDialog.tsx`. Test: `tests/client/glocal-listing.test.cjs`.

**Interfaces:** Consumes Task 7's `GlocalListingInput`. `useGlocalListing` takes a new `isAdmin: boolean` input; `GlocalListingValues = { isPublished, isPinned: boolean; titleEn, descriptionEn, priceNoteEn, unitEn, materialsEn: string }`; `checkListing(values, { isAdmin })` includes `isPinned` only for admins and never fails on a missing category.

- [ ] **Step 1: Rewrite the tests:**
  - `a missing listing opens with defaults`;
  - `saving sends only the listing fields, with empty text as null`;
  - `a head's save does not send isPinned`;
  - `an admin sees and sends pinned`;
  - `shows the product's Thai name read-only`.

  Keep the refusal, focus, failed-read, account-change and dialog tests. Remove the category, certification and price-on-request tests.
- [ ] **Step 2: Run them to see them fail.** `node --test tests/client/glocal-listing.test.cjs`.
- [ ] **Step 3: Implement.** Thai labels match Task 6's wording. English labels: Published on Glocal, Pinned, English name, English description, English price note, English unit, English materials. `isAdmin` comes from `useAuth()` (the NetZero slot user's `role === 'admin'`), as `ProductFormDialog` does.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 10: Glocal — public category labels

**Files:** Modify `src/features/ProductDetail/ProductDetail.tsx`, `src/features/Showroom/Showroom.tsx`. Test: add to the existing client test that renders them, or create `tests/client/catalog-labels.test.cjs`.

- [ ] **Step 1: Write the failing test** `product page shows the category label`: a product with category `food-beverage` renders `Food and drinks` in English and `อาหารและเครื่องดื่ม` in Thai; category `vegetable` (an old cached value) renders `vegetable`.
- [ ] **Step 2: Run it to see it fail.**
- [ ] **Step 3: Implement** with `categoryLabel(product.category, language)`.
- [ ] **Step 4: Run the full suite.** `npm test && npm run typecheck && npm run build`. Expected: all PASS and the build succeeds.
- [ ] **Step 5: Commit.**

### Task 11: Rehearsal, walk-through and records

- [ ] **Step 1: Full suites.**
  - NetZero: `cd netzero-server && npx jest`; `cd netzero-client && CI=true npx react-scripts test --watchAll=false && npm run build`; `NETZERO_TEST_MYSQLD=$(which mysqld) node --test tests/products tests/courses tests/communities`.
  - Glocal: `npm test` (with the MySQL-backed tests enabled as in phase 2), `npm run typecheck`.

  Expected: all PASS. Record the counts.
- [ ] **Step 2: Rehearse the migration** on a scratch MySQL loaded from `~/NetZero-production-backups/2026-12-18-image-gate/database.sql`:
  1. Capture `GET /api/v1/glocal/products?limit=50` from an old-code API pointed at it.
  2. Run Part A, then start the new API on it and capture again.
  3. Diff the two captures. Expected: only `category` values differ (`vegetable` or `fruit` → `fruit-vegetable`).
  4. Run Part B and restart. Expected: readiness passes.

  Keep the capture script in the scratchpad, not the repository.
- [ ] **Step 3: Walk-through on the development stack** (spec section 9 list), as seller, head and admin on both sites. Remove test data afterwards. Restart the Glocal dev container after the BFF changes (`docker restart glocal-client-dev-glocal-1`).
- [ ] **Step 4: Whole-branch review** of both branches by a fresh reviewer, then fix and re-review.
- [ ] **Step 5: Records.**
  - Add the result record `docs/server/architecture-logs/code-changes/2026-12-18-product-single-source.md` (canonical).
  - Add index lines to NetZero `docs/server/implementation-plans/CURRENT.md`, `docs/server/architecture-logs/CURRENT.md` and Glocal `docs/client/implementation-plans/CURRENT.md`, committing only those added lines (`git add -p` is unavailable; stage with `git apply --cached` of a patch holding only the new line).
  - Merge both branches to `main` with the full suites green, and remove the worktrees.

### Task 12: Production release (each step needs the user's go-ahead at the time)

Follow spec section 8 exactly: backup and catalog capture → Part A → NetZero release (Jenkins, per `docs/server/DOCKER-AND-DEPLOYMENT-GUIDE.md`) → Glocal release to the next port, with the previous one kept → catalog diff and a quick check of both forms → Part B. Record each step's result in the canonical record. Stop at the first failed check and ask.
