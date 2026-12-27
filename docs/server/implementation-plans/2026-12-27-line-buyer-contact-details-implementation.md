# LINE Buyer Contact Details Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** approved by the user and released to production 2026-12-27 (NetZero `b83b6d6`, Glocal `79a3808`). The release also added `line_link_changes.copied_contact_fields`; the [result](../architecture-logs/code-changes/2026-12-27-line-buyer-contact-details.md) describes what shipped.

**Goal:** A person with neither a NetZero nor an ASEM account can buy through LINE, optionally leave a phone number, address and LINE ID, and the seller sees who ordered and how to reach them.

**Architecture:** Extend the existing automatic LINE account: a `users` row plus a `line_account_links` row with `is_line_only=1`. Two nullable columns on `line_account_links` hold the LINE name and the LINE ID the person typed. Phone and address stay on `users`, and each order keeps its own `shipping_address`.

**Tech Stack:** Node 24, Express 4, mysql2, Joi, Jest 29, `node:test` MySQL suites; React 18 (`react-scripts`), Testing Library; Glocal Next.js with `node:test` in jsdom.

**Spec:** the Design section below. It extends the [LINE and web product assistant design](2026-12-17-line-and-web-product-assistant-design.md) (sections 6.4, 6.10, 6.13).

## Design

### What changes for people

- **Without an account** (already works): a person asks the bot about products and stock. No person record is created.
- **Creating the account:** the "We'll create a NetZero buyer account for your LINE" notice gains three optional fields: phone number, address, LINE ID. Continue works with all of them blank.
- **Connect page:** a person whose LINE has no account sees "Continue with LINE only", which leads to that notice.
- **Reserving:** the form is prefilled from the saved details and also offers the LINE ID field. Delivery still needs an address. Phone and LINE ID stay optional.
- **Seller:** Glocal's Sales tab shows the LINE name and typed LINE ID, and never the placeholder email.

### Rules

- LINE's internal user id (`U…`) is never returned to a seller or client. It cannot be used to add or message a person outside our bot.
- The LINE name is refreshed on every LINE sign-in and on connect. A blank name from LINE never erases a stored one.
- **Connecting an existing account** copies the automatic account's phone and address into the target only where the target's value is blank.
- **Undo** clears the target's phone or address when it equals the automatic account's non-blank value, so a mistaken connect does not leave contact details in someone else's account. Known limit: if both accounts already held the identical value before the connect, undo clears it from the target too.

### Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| A. Extend `users` + `line_account_links` | Two nullable columns; reservations, permissions, connect and undo keep working. LINE buyers stay in `users` with placeholder emails | **Chosen by the user** |
| B. Address book table | Useful only for several saved addresses per person | Not needed now |
| C. LINE customers separate from `users` | `product_reservations.user_id` requires a user; orders, rights and connect would need rework | Rejected |

### Not included

"Message buyer" through the bot, several saved addresses, ordering without the one-tap LINE account, and requiring a phone number or LINE ID to reserve.

## Global Constraints

- General-architecture `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c` and the [NetZero architecture guide](../../GENERAL_ARCHITECTURE.md) apply. Routes import only middleware, validators and their controller; controllers call one service operation; services own transactions; SQL lives only in models; `utils/` stays pure.
- `node tests/architecture/checkApiConventions.cjs` passes after every server task. No route is added.
- Column definitions, exactly: `display_name VARCHAR(100) NULL`, `contact_line_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL`, after `linked_at`, in that order.
- API field names: `contactLineId` in LINE requests and responses; `customer.lineName` and `customer.lineContactId` in reservations.
- LINE ID rule, same on server and client: trim, lower-case, then `/^@?[a-z0-9._-]{1,20}$/`. Blank is stored as `NULL`.
- Phone: at most 20 characters. Address: at most 500. Both optional.
- Logs never contain contact details, LINE names, LINE IDs or tokens.
- Work on branch `line-buyer-contact` in a worktree of each repository. Leave other sessions' uncommitted files alone. Merge, push and deploy only with the user's approval.
- MySQL suites must really run: a skipped suite is not a pass. Set `NETZERO_TEST_MYSQLD=/opt/homebrew/opt/mysql@8.0/bin/mysqld`.

## Review Focus

1. **Connected to the wrong account, then undone:** the person's phone and address must not stay in the other account. (Task 3)
2. **LINE returns no name:** the stored name stays. (Task 2)
3. **LINE ID typed with spaces, capitals, `@`, Thai text or a URL:** the first three are normalised or accepted; the others get a clear message and keep what was typed. (Tasks 2, 5)
4. **New API started before the database upgrade:** it refuses to start with `PIPELINE_SCHEMA_NOT_READY`, instead of breaking every reservation list. (Task 1)
5. **An older open LIFF page saves contact without `contactLineId`:** the saved LINE ID is unchanged. (Task 2)

## File map

| File | Responsibility |
|---|---|
| `netzero-server/sql/upgrades/2026-12-27-line-buyer-contact.sql` (new) | Adds the two columns; safe to run twice |
| `netzero-server/sql/seed/create/45-line_account_links.sql` | Canonical table definition |
| `netzero-server/src/config/pipelineReadiness.js` | Startup check for the columns |
| `netzero-server/src/utils/lineAccountEmail.js` (new) | Placeholder email domain and check |
| `netzero-server/src/utils/lineFields.js` | `contactLineIdField` |
| `netzero-server/src/models/LineAccountLink.js` | Reads and writes the columns |
| `netzero-server/src/services/LineAccountService.js`, `LineLinkService.js`, `LineService.js` | Create, name refresh, connect copy, undo clear, contact update |
| `netzero-server/src/models/ProductReservation.js` | Seller-facing LINE fields, placeholder email hidden |
| `netzero-client/src/liff/contactFields.js` (new) | Client-side contact normalising and checks |
| `netzero-client/src/liff/*`, `pages/LiffLink.js`, `pages/LiffReserve.js` | Forms |
| `glocal-project/src/features/Dashboard/sections/SellingSection/SalesTab.tsx` | Seller view |

---

### Task 1: Schema, upgrade and startup check

**Files:**
- Create: `netzero-server/sql/upgrades/2026-12-27-line-buyer-contact.sql`
- Modify: `netzero-server/sql/seed/create/45-line_account_links.sql`, `netzero-server/src/config/pipelineReadiness.js`
- Test: `tests/line/schema.test.cjs`

**Interfaces:**
- Produces: `line_account_links.display_name` and `line_account_links.contact_line_id`, both nullable.

- [ ] **Step 1: Write the failing tests** in `tests/line/schema.test.cjs`.
  - Extend the expected `line_account_links` shape:

    ```js
    'linked_at bigint unsigned not null',
    'display_name varchar(100) null',
    `contact_line_id varchar(32) null ${ascii}`
    ```
  - In "upgrade adds the same tables…", insert one user and one link after the 2026-12-18 file, run the new file, then compare with the canonical schema. The compared column count becomes 48. Assert the existing link row survives with both new columns `null`.
  - In "upgrade is safe to run twice", run the new file twice and assert `describeTables` is unchanged. Do not re-run it through the 2026-12-18 file only.
  - Add `test('startup refuses a schema without the LINE contact columns')`: on the upgraded database, drop `contact_line_id`, then

    ```js
    await assert.rejects(verifyPipelineReadiness({ tx: connection, imageRetirementEnabled: false }),
      { code: 'PIPELINE_SCHEMA_NOT_READY' });
    ```
    Assert `error.cause.message` names `contact_line_id`, so an unrelated missing table cannot pass the test. Restore the column by running the new file again.
- [ ] **Step 2: Run and see it fail.** `NETZERO_TEST_MYSQLD=/opt/homebrew/opt/mysql@8.0/bin/mysqld node --test --test-concurrency=1 tests/line/schema.test.cjs`. Expected: FAIL on the missing columns.
- [ ] **Step 3: Implement.**
  - Add the columns to the canonical CREATE file.
  - In the upgrade, add each column only when `information_schema.COLUMNS` for `DATABASE()` lacks it, using `PREPARE`/`EXECUTE`. MySQL has no `ADD COLUMN IF NOT EXISTS`. The header states: back up first, apply after `2026-12-18-line-assistant.sql` and before the new API, no row is changed, and the previous API keeps working with the columns present.
  - In `verifyPipelineReadiness`, add `SELECT display_name, contact_line_id FROM line_account_links LIMIT 0`.
- [ ] **Step 4: Run again,** plus every `tests/pipeline/*.test.cjs` file, one at a time. Expected: PASS, none skipped.
- [ ] **Step 5: Commit** "Add LINE name and contact id columns to LINE account links".

### Task 2: Save contact details and the LINE name

**Files:**
- Create: `netzero-server/src/utils/lineAccountEmail.js`, `netzero-server/src/services/LineService.test.js`
- Modify: `src/utils/lineFields.js`, `src/validators/lineAuthValidator.js`, `src/validators/lineValidator.js`, `src/models/LineAccountLink.js`, `src/services/LineAccountService.js`, `src/services/LineLinkService.js`, `src/services/LineService.js`, `src/services/UserService.js`, `src/controllers/LineAuthController.js`, `src/controllers/LineController.js`, `src/controllers/lineSerializer.js` (all under `netzero-server/`)
- Test: `src/services/LineAccountService.test.js`, `src/routes/lineAuthRoutes.test.js`, `src/routes/lineRoutes.test.js`, `tests/line/accounts-mysql.test.cjs`

**Interfaces:**
- Consumes: the Task 1 columns.
- Produces:
  - `POST /auth/line/account` body `{ idToken, contact?: { phoneNumber?, address?, contactLineId? } }`
  - `PUT /line/me/contact` body `{ phoneNumber, address, contactLineId? }`
  - `GET /auth/line/link` data gains `contactLineId: string | null`
  - `LineAccountLink`: mapped rows gain `displayName`, `contactLineId`; `insert` and `repoint` accept both as optional; new `updateDisplayName({ lineUserId, displayName }, { tx })` and `updateContactLineId({ userId, contactLineId }, { tx })`, each returning a boolean
  - `utils/lineAccountEmail.js`: `LINE_EMAIL_DOMAIN = 'line-users.invalid'`, `isPlaceholderEmail(email): boolean`

- [ ] **Step 1: Write the failing service tests** in `LineAccountService.test.js`.

  ```js
  test('optional contact details are saved with the new account', async () => {
    // createAutomaticAccount({ idToken: 'token', contact: { phoneNumber: '0812345678', address: '1 Main Road', contactLineId: 'somchai.j' } })
    expect(userModel.insert.mock.calls[0][0]).toMatchObject({ phoneNumber: '0812345678', address: '1 Main Road' });
    expect(linkModel.insert.mock.calls[0][0]).toMatchObject({ displayName: 'Somchai', contactLineId: 'somchai.j' });
  });
  ```
  Also add:
  - `'an account is created with no contact details'`: phone, address and `contactLineId` are all `null`.
  - `'sign-in refreshes a changed LINE name'`: `updateDisplayName` is called once with the new name, inside the transaction.
  - `'sign-in keeps the stored name when LINE sends none or the same one'`: `updateDisplayName` is not called for `''`, `'   '` or an equal name.
- [ ] **Step 2: Write the failing route tests.**
  - `/account` with `{ idToken }` still calls the service with exactly `{ idToken }`. With `contact`, it passes the normalised object.
  - `contactLineId` table: `' Somchai.J '` → `'somchai.j'`, `'@shop'` → `'@shop'`, `''` → `null`. `'สมชาย'`, `'https://line.me/x'`, `'a b'` and 22 characters → 400 with the service not called.
  - `/account` with a 21-character phone number or 501-character address → 400.
  - `PUT /line/me/contact` without `contactLineId` keeps today's exact service call and response. With it, the response also has `contactLineId`.
  - `GET /auth/line/link` returns `contactLineId`, and `null` when unlinked.
- [ ] **Step 3: Write the failing `LineService.test.js`,** built with a factory `createLineService({ userService, links, withTransaction })`.
  - Omitted `contactLineId`: the link is never written.
  - Present: user and link are written with the same `tx`.
  - No link row for the user: rejects with `NOT_FOUND`, so the phone and address roll back too.
- [ ] **Step 4: Run and see them fail.** `cd netzero-server && npx jest src/services/LineAccountService.test.js src/services/LineService.test.js src/routes/lineAuthRoutes.test.js src/routes/lineRoutes.test.js`
- [ ] **Step 5: Implement.**
  - `contactLineIdField` in `utils/lineFields.js`: Joi string, trim, lower-case, the shared pattern, `''` and `null` become `null`. Its message is "Enter a LINE ID using letters, numbers, dots, dashes or underscores" and never repeats the value.
  - `repoint` writes both columns with `COALESCE(?, column)`: they describe the LINE person, so they survive a repoint unless a new value is given.
  - `signInVerified` takes the verified identity instead of only the id, including on the lost-race path.
  - `connectLocked` receives `displayName` from the verified token and passes it to `insert`/`repoint`.
  - The stored `display_name` is the trimmed LINE name or `null`, never the `LINE user` fallback used for `firstName`.
  - `UserService.updateContact(input, { tx } = {})` passes `tx` to its model calls.
  - `LineAccountService` uses `LINE_EMAIL_DOMAIN` in place of its own constant.
- [ ] **Step 6: Extend `accounts-mysql.test.cjs`:** create with contact details and read back both rows; create without them; sign in with a new Thai-and-emoji name and read it back unchanged; two racing creates still give one account.
- [ ] **Step 7: Run** Step 4's command, `accounts-mysql.test.cjs` with `NETZERO_TEST_MYSQLD`, and the convention check. Expected: PASS.
- [ ] **Step 8: Commit** "Save optional contact details and the LINE name for LINE buyers".

### Task 3: Carry contact details through connect and undo

**Files:**
- Modify: `netzero-server/src/services/LineLinkService.js`
- Test: `netzero-server/src/services/LineAccountService.test.js`, `tests/line/connect-mysql.test.cjs`

**Interfaces:**
- Consumes: `User.updateById(userId, { phoneNumber?, address? }, { tx })`. `lockAuthState` already returns both fields.
- Produces: no API change.

- [ ] **Step 1: Write the failing MySQL tests** in `connect-mysql.test.cjs`.
  - `'connect fills only blank contact details'`: automatic account has phone `0811111111` and address `A`; target has phone `0822222222` and a blank address. After connect, the target has `0822222222` and `A`.
  - `'undo removes the contact details the connect copied'`: after undo, the target's address is `NULL`, its phone is still `0822222222`, and the automatic account still has both of its own values.
  - `'undo keeps contact details changed after the connect'`: the target's address is changed to `B` before undo and stays `B`.
  - `'a typed LINE ID survives connect and undo'`: `contact_line_id` is unchanged after each.
- [ ] **Step 2: Run and see them fail.** `NETZERO_TEST_MYSQLD=/opt/homebrew/opt/mysql@8.0/bin/mysqld node --test --test-concurrency=1 tests/line/connect-mysql.test.cjs`
- [ ] **Step 3: Implement** two pure helpers in `LineLinkService.js`, each returning only the fields to write:
  - `contactToCopy(from, target)`: fields blank on `target` and non-blank on `from`.
  - `contactToClear(from, target)`: `null` for each field where `from` is non-blank and equal to `target`.

  Blank means `null`, `''` or only spaces. Call `users.updateById` only when a field is returned, inside the existing transaction and after the existing user locks, so the lock order does not change. Add `updateById` to the unit test's `userModel` fake.
- [ ] **Step 4: Run** the MySQL suite, `npx jest src/services/LineAccountService.test.js` and the convention check. Expected: PASS.
- [ ] **Step 5: Commit** "Carry contact details through LINE connect and undo".

### Task 4: Show LINE details to the seller in the API

**Files:**
- Create: `netzero-server/src/models/ProductReservation.test.js`
- Modify: `netzero-server/src/models/ProductReservation.js`
- Test: `tests/line/reserve-mysql.test.cjs`

**Interfaces:**
- Consumes: `isPlaceholderEmail` from Task 2.
- Produces: `reservation.customer` gains `lineName: string | null` and `lineContactId: string | null`. `customer.email` is `null` for a placeholder address. `ProductReservationController` already passes `customer` through unchanged.

- [ ] **Step 1: Write the failing tests.**
  - Unit, with a fake `tx`: a row with email `line-ab@line-users.invalid` maps to `customer.email === null`; `someone@example.com` is kept.
  - MySQL `'the seller sees LINE contact details and never the internal LINE id'`: seed a buyer with a name and LINE ID, reserve, then call `getMyProductReservations` as the seller.

    ```js
    assert.equal(order.customer.lineName, 'Somchai');
    assert.equal(order.customer.lineContactId, 'somchai.j');
    assert.equal(JSON.stringify(order).includes(buyer.lineUserId), false);
    ```
  - MySQL: a website-only buyer has both fields `null` and appears exactly once.
  - MySQL: an event manager who does not manage the product still receives `customer: null` from `getEventReservations`.
- [ ] **Step 2: Run and see them fail.** `cd netzero-server && npx jest src/models/ProductReservation.test.js`, and `reserve-mysql.test.cjs` with `NETZERO_TEST_MYSQLD`.
- [ ] **Step 3: Implement.** Add `LEFT JOIN line_account_links lal ON lal.user_id = pr.user_id` to `RESERVATION_JOINS` and select `lal.display_name AS customer_line_name, lal.contact_line_id AS customer_line_contact_id`. `user_id` is unique in that table, so rows cannot multiply. Never select `lal.line_user_id`.
- [ ] **Step 4: Run** both again, then the whole server suite (`npx jest`) and the convention check. Expected: PASS. `assistantBoundary.test.js` must stay green: the AI still receives no contact details.
- [ ] **Step 5: Commit** "Show LINE name and contact id on seller reservations".

### Task 5: LIFF forms

**Files:**
- Create: `netzero-client/src/liff/contactFields.js`, `contactFields.test.js`, `AccountNotice.test.js` (same folder)
- Modify: `netzero-client/src/api/line.js`, and under `netzero-client/src/liff/`: `liffSession.js`, `SignInGate.js`, `AccountNotice.js`, `pages/LiffLink.js`, `pages/LiffReserve.js`, `pages/testDeps.js`
- Test: `src/api/line.test.js`, `src/liff/liffSession.test.js`, `src/liff/pages/LiffLink.test.js`, `src/liff/pages/LiffReserve.test.js`

**Interfaces:**
- Consumes: the Task 2 request and response fields.
- Produces:
  - `normalizeContact({ phoneNumber, address, contactLineId })` returns the three as trimmed strings, the LINE ID lower-cased
  - `contactProblem(contact): string | null`
  - `api.account(idToken, contact?)`, `createLineAccount(contact?)`, `api.saveContact({ phoneNumber, address, contactLineId? })`

- [ ] **Step 1: Write the failing tests.**
  - `contactFields.test.js`: the same LINE ID table as Task 2; a 21-character phone number is refused; all blank is accepted.
  - `AccountNotice.test.js`:
    - Continue with every field blank calls `onContinue` once with three empty strings.
    - Filled fields are passed normalised.
    - `'สมชาย'` as LINE ID shows an alert, does not call `onContinue`, and keeps every typed value.
    - A failed create keeps the typed values.
  - `liffSession.test.js`: `createLineAccount()` posts exactly `{ idToken }`; with one filled field it posts `contact` holding only the filled fields.
  - `LiffLink.test.js`: a person with no LINE account sees "Continue with LINE only", which goes to `next`, or to `/liff/reservations` without one, and does not call `createLineAccount`. The button is absent while checking, when the check failed, and when an account already exists.
  - `LiffReserve.test.js`:
    - The LINE ID is prefilled from `api.status()`.
    - Changing it calls `saveContact` with all three fields before `reserve`; leaving it alone does not call `saveContact`.
    - If `api.status()` fails, the form still opens, and a save omits `contactLineId` unless the person typed one, so an unknown saved value is not erased.
- [ ] **Step 2: Run and see them fail.** `cd netzero-client && CI=true npx react-scripts test src/liff src/api/line.test.js`
- [ ] **Step 3: Implement** with this exact copy:
  - Labels: `Phone number (optional)`, `Address (optional)`, `Your LINE ID (optional)`. Hint under the LINE ID: `Find it in LINE under Settings > Profile. It is not your display name.`
  - On the notice and above the Reserve button: `Sellers you order from will see your LINE name and the contact details you provide.`
  - LINE ID problem: `Enter a LINE ID using letters, numbers, dots, dashes or underscores.`
  - Connect page: text `No NetZero or ASEM account?` and button `Continue with LINE only`.

  `useWhatMoves` returns `needsAccount: true` when sign-in answers `needs-account`; that flag alone shows the button. Existing Reserve-form labels `Delivery address` and `Phone number` stay, because delivery requires the address. The account is still created only by pressing Continue on the notice.
- [ ] **Step 4: Run** Step 2's command, then the full client suite and `npm run build`. Expected: PASS and a clean build.
- [ ] **Step 5: Commit** "Ask LINE buyers for optional contact details".

### Task 6: Glocal Sales tab

**Files (in `glocal-project/`):**
- Modify: `src/lib/contracts/netzeroDashboard.ts`, `src/features/Dashboard/sections/SellingSection/SalesTab.tsx`
- Test: `tests/client/sales-tab.test.cjs`

**Interfaces:**
- Consumes: `customer.lineName`, `customer.lineContactId` from Task 4. Both are optional in the TypeScript type, so Glocal also works against the older API.

- [ ] **Step 1: Write the failing tests.**
  - `'shows the LINE name and LINE ID of a LINE buyer'`: `lineName: 'Somchai LINE'`, `lineContactId: 'somchai.j'` and `email: null` show both values and no Email row.
  - `'leaves LINE rows out when NetZero sends none'`: neither label appears for the existing fixture.
  - `'shows the LINE name as text'`: a name of `<b>x</b>` renders literally.
- [ ] **Step 2: Run and see them fail.** `node --test tests/client/sales-tab.test.cjs`
- [ ] **Step 3: Implement.** Add rows after `buyer` in `buyerDetails`. English labels: `LINE name`, `LINE ID`. Thai: `ชื่อใน LINE`, `LINE ID`. Plain text only, no link: adding someone by ID works only if they allow it in LINE.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** in the Glocal repository "Show LINE buyer details in the Sales tab".

### Task 7: Development check, records and release

- [ ] **Step 1: Check in development.** Apply the upgrade to `netzero_dev`, then, with a LINE id that has no account:
  1. Create an account with every field blank.
  2. Create another with all three filled, and reserve for delivery.
  3. Confirm the order in Glocal's Sales tab shows the LINE details and no placeholder email.
  4. Connect a real account and undo it; check the contact details of both accounts.

  Record anything that could not be tested without a phone as unverified.
- [ ] **Step 2: Review the whole branch,** then record the result in `docs/server/architecture-logs/code-changes/2026-12-27-line-buyer-contact-details.md`. Link it from both NetZero architecture indexes and Glocal's client index. Add the upgrade to the deployment guide.
- [ ] **Step 3: Ask the user** before merging and pushing each repository.
- [ ] **Step 4: Release, with separate approval,** in this order:
  1. Take and verify a production database backup.
  2. Apply `2026-12-27-line-buyer-contact.sql` and confirm both columns exist.
  3. Release the NetZero API and client together.
  4. Release Glocal.
  5. Check that website reservations load, then do one phone order.

  **Rollback:** redeploy the previous NetZero release and leave the columns in place; the older code ignores them.
