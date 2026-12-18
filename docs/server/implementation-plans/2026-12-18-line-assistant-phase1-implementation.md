# LINE product assistant, Phase 1: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People can ask about NetZero products in LINE groups and in a private chat, and reserve, list and cancel their own reservations on LIFF pages. Each LINE user gets a buyer-only NetZero account automatically, and can optionally connect an existing NetZero or ASEM account, with an undo.

**Architecture:** Everything runs in `netzero-server` behind the `LINE_ASSISTANT_ENABLED` switch, and a broken LINE setup turns off only this feature (design 6.11).
- **Sign-in.** LINE sign-in issues `netzero-line-liff` sessions through the existing `SessionService`. A client policy file and the `clientScope` middleware limit those sessions to buyer routes.
- **The bot.** A signed webhook hands events to background work. A read-only AI service answers. Code renders replies, Reserve tickets and notices.
- **The LIFF pages** are a separate React entry of `netzero-client`, served under `/liff/` with a strict content security policy.

**Tech stack:**
- **Server:** Node 24, Express 4, mysql2, Joi, express-rate-limit 7, Jest 29 with supertest, `node:test` MySQL suites (`NETZERO_TEST_MYSQLD`), MySQL 8.4.5, and `@openai/agents` (the version the chat server uses, `^0.3.3`).
- **Client:** React 18 with `react-scripts` 5, React Router 6 (`HashRouter`), Testing Library, `@line/liff`, and nginx.

**Spec:** [LINE and web product assistant design](2026-12-17-line-and-web-product-assistant-design.md), approved by the user on 2026-12-18. The three proposed open choices are accepted: groups search all products; an ASEM password change keeps the LINE link; ASEM connect may fall back to an external browser. Section numbers below (for example "6.4") refer to that design.

## Global Constraints

- **Architecture rules.** Pinned general-architecture `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c` and the [NetZero architecture guide](../../GENERAL_ARCHITECTURE.md) apply.
  - `node tests/architecture/checkApiConventions.cjs` passes after every task.
  - Every route change updates `tests/architecture/routeInventory.txt` from `node tests/architecture/checkApiConventions.cjs --routes`.
- **Layers:**
  - routes import only middleware, validators and their own controller;
  - controllers call one service operation and use `asyncHandler` and `sendSuccess`;
  - services take plain values and own transactions through `withTransaction(fn, context)`;
  - SQL lives only in models; every model write takes `{ tx }`;
  - provider I/O lives only in adapters;
  - `utils/` stays pure;
  - no middleware imports a service (`APPROVED_BOUNDARY_EDGES` stays empty);
  - new files never declare a `class`.
- **Errors** are `applicationError(code, message)` with codes from `src/errors/applicationError.js` `ERROR_STATUS`. Messages for statuses below 500 must be safe to show. The only new codes are `ORDER_TICKET_NOT_YOURS: 403` and `ORDER_TICKET_EXPIRED: 410`.
- **Client ids** come only from `src/security/clientPolicy.js`. `'netzero-line-liff'` is a public client: no proof and no `auth_clients` row.
- **Fixed values from the design:**

  | Rule | Value |
  |---|---|
  | Order tickets | 30-minute expiry, single use, ids 32 random bytes base64url (43 characters), stored as SHA-256 hex |
  | Undo offers | 7 days |
  | ID token age for connect | at most 300 s (`iat`) |
  | Fresh website session for connect | at most 600 s old (`auth_sessions.created_at`) |
  | Pending reservations per LINE account | at most 5 |
  | Webhook | body ≤ 64 KB; events older than 300 s dropped; duplicate `webhookEventId` dropped |
  | Search results | at most 5 products |
  | `get_product` description | about 300 characters |
  | History | last 6 turns within 30 minutes |
  | Model calls per message | at most 3 |
  | Reply length | about 300 output tokens |
  | Per-sender rate | 20 messages per 10 min |
  | Per-group rate | 30 messages per 10 min |
  | Retention | conversation turns 7 days; webhook event ids and bot message ids 1 day; tickets deleted 1 day after expiry |
  | Provider calls | about 5 s timeout for LINE, about 20 s for OpenAI, no retries, 64 KB response cap |
  | Breaker | opens after 5 failures in 30 s; 30 s open; one probe |
  | Assistant database pool | 2 connections, queue limit 16 |

- **Secrets** come only from absolute-path secret files, never `process.env` values or logs: the LINE channel secret, the LINE access token, the LINE Login channel id, the OpenAI key and the log-hash key. The OpenAI key goes to the adapter as an argument.
- **Logs** never contain message text, bodies, tokens, passwords or raw LINE user ids. LINE ids are logged as a keyed hash.
- **Settings** go in `netzero-server/src/config/env.js`, both `.env.*.example` files, and both `docker-compose.dev.yml` and `docker-compose.prod.yml`, in the same change that reads them.
- **Schema.** One CREATE file and one comment-only INSERT file per new table (`sql/seed/create|insert/45`–`50`), plus one reviewed upgrade, `sql/upgrades/2026-12-18-line-assistant.sql`. The seed README count goes from 45 to 51 tables.
- **Work rules.**
  - Work on branch `line-assistant` and commit by path (`git commit -- <paths>`). The user has not authorized commits yet; ask before the first one.
  - Merge to `main` only after the full CI script (`scripts/jenkins-ci.sh`) passes in a worktree. Production steps (Task 25) each need their own authorization.
  - Record outcomes in `docs/server/architecture-logs/code-changes/` (Task 26).

## Review Focus

These are inputs no task's tests cover yet, each now pinned by a test in the owning task:
- **Two LIFF opens race for a new LINE id.** Both press Continue at once: exactly one account and link, and both pages get a session for it (Task 7, `concurrent account creation yields one account`).
- **A person holds the order page past 30 minutes,** then presses Reserve: `ORDER_TICKET_EXPIRED` with nothing reserved, and the page says "This order form has expired. Ask the bot again" (Task 11, `expired ticket at submit reserves nothing`; Task 21 copy test).
- **LINE resends a webhook while the first delivery is still being answered:** one AI run and one reply (Task 15, `redelivered event while in flight runs once`).
- **OpenAI hangs** for longer than the reply window: the person gets the busy reply before the reply token runs out, and the late AI result is discarded, never sent (Task 15, `late AI result is never sent`).
- **The connected account is deactivated after a connect,** and then Undo is pressed: the automatic account comes back and the moved orders return (Task 9, `undo after target deactivation restores`).

---

## File map

**Server (`netzero-server/`)**

| Path | Responsibility |
|---|---|
| `sql/seed/create/45-line_account_links.sql` … `50-assistant_conversations.sql`, matching `insert/` comment files, `sql/upgrades/2026-12-18-line-assistant.sql` | Schema (Task 1) |
| `src/security/clientPolicy.js` | Client ids and their rules; the buyer-only allow-list (Task 2) |
| `src/security/logIdentifiers.js` | `hashLineId(key, lineUserId)` (Task 5) |
| `src/middleware/clientScope.js` | Buyer-only rule for verified `netzero-line-liff` tokens (Task 3) |
| `src/middleware/lineWebhookTransport.js` | Raw body (64 KB) and signature check (Task 14) |
| `src/adapters/providerHttp.js` | Bounded JSON and form/JSON POST with timeout, `redirect: 'error'` and typed failures (Task 4) |
| `src/adapters/lineLoginClient.js`, `src/adapters/lineMessagingClient.js`, `src/adapters/openAiAssistantClient.js` | Provider adapters (Tasks 4 and 16) |
| `src/models/ProviderHealth.js`, `src/services/ProviderBreaker.js` | One breaker for all providers; `AsemBreaker.js` becomes a thin wrapper (Task 5) |
| `src/config/lineSecrets.js`, `src/config/keyedQuota.js`, `src/config/lineRuntime.js` | Secret reader, in-memory keyed quota, feature runtime (Task 6) |
| `src/models/LineAccountLink.js`, `LineLinkChange.js`, `LineOrderTicket.js`, `LineWebhookEvent.js`, `LineBotMessage.js`, `AssistantConversation.js` | New tables |
| `src/services/LineAccountService.js` | LINE sign-in, automatic accounts, connect and move, undo, unlink, `resolveLinkedUser` (Tasks 7–9) |
| `src/services/LineOrderTicketService.js` | Ticket create, check and consume (Task 11) |
| `src/services/LineEventService.js` | Webhook event routing, ordering, limits, background runner, rendering (Tasks 15 and 17) |
| `src/services/AssistantReadService.js`, `src/services/AssistantService.js` | Read-only lookups; the agent (Task 16) |
| `src/utils/lineFlexMessages.js`, `src/utils/lineText.js` | Pure message builders (Task 13) |
| `src/routes/lineAuthRoutes.js`, `lineRoutes.js`, `lineWebhookRoutes.js`, with controllers `LineAuthController`, `LineController`, `LineWebhookController` and validators `lineAuthValidator`, `lineValidator`, `lineWebhookValidator` | HTTP surface (Tasks 10, 11 and 14) |
| `scripts/setupLineRichMenu.js` | Operator script for the rich menu (Task 17) |
| `src/middleware/lineRateLimits.js` | `lineAuthLimiter`, `lineTicketLimiter`, `lineWebhookLimiter` (Tasks 10 and 14) |
| Changed: `server.js`, `security/jwtProfile.js`, `services/SessionService.js`, `models/AuthSession.js`, `models/User.js`, `models/ProductReservation.js`, `services/ReservationService.js`, `services/AuthService.js`, `services/UserService.js`, `services/AsemLoginService.js`, `services/LocalHandoffService.js`, `validators/handoffValidator.js`, `validators/reservationValidator.js`, `validators/userValidator.js`, `middleware/apiAdmission.js`, `config/federation.js`, `config/env.js`, `errors/applicationError.js` | As each task states |

**Client (`netzero-client/`)**

| Path | Responsibility |
|---|---|
| `src/index.js` | Renders `LiffApp` (lazy) for paths under `/liff/`, otherwise `App` (Task 20) |
| `src/liff/LiffApp.js`, `liffSdk.js`, `liffSession.js`, `liffAsem.js` | LIFF shell, SDK wrapper, in-memory session, ASEM connect (Tasks 20 and 22) |
| `src/liff/pages/LiffReserve.js`, `LiffReservations.js`, `LiffLink.js`, `LiffUndo.js`, `LiffAsemComplete.js`, `src/liff/ConnectBanner.js` | Pages (Tasks 20–22) |
| `src/api/endpoints.js`, `src/api/line.js` | Shared request paths; LINE API calls taking an axios instance (Task 20) |
| `src/pages/Profile/LineSection.js` | Website link status and password unlink (Task 23) |
| `nginx.conf`, `Dockerfile` | `/liff/` location with CSP, query-free log, `INLINE_RUNTIME_CHUNK=false` (Task 24) |

**Repository:** `tests/line/*.test.cjs` (MySQL suites), `tests/architecture/liffDelivery.test.cjs`, `tests/architecture/checkNoInlineScripts.cjs`, `scripts/jenkins-ci.sh`.

---

## Part R1: `netzero-server` sign-in and linking

### Task 1: Schema for the six LINE tables

**Files:**
- Create: `netzero-server/sql/seed/create/45-line_account_links.sql`, `46-line_link_changes.sql`, `47-line_order_tickets.sql`, `48-line_webhook_events.sql`, `49-line_bot_messages.sql`, `50-assistant_conversations.sql`
- Create: the matching comment-only files in `sql/seed/insert/`
- Create: `netzero-server/sql/upgrades/2026-12-18-line-assistant.sql`
- Modify: `netzero-server/sql/seed/README.md` (the table count, the 45–50 note)
- Test: `tests/line/schema.test.cjs`

**Interfaces:**
- Produces these tables, all `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`. "ascii" means `CHARACTER SET ascii COLLATE ascii_bin`, and times are epoch seconds:

  | Table | Columns and keys |
  |---|---|
  | `line_account_links` | `line_user_id` VARCHAR(64) ascii PK; `user_id` INT NOT NULL UNIQUE, FK `users(id)` ON DELETE CASCADE; `is_line_only` TINYINT(1) NOT NULL; `credential_generation` INT UNSIGNED NOT NULL; `linked_at` BIGINT UNSIGNED NOT NULL |
  | `line_link_changes` | `id` CHAR(64) ascii PK (SHA-256 hex of the undo id); `line_user_id` VARCHAR(64) ascii NOT NULL; `from_user_id` INT NULL, FK users; `to_user_id` INT NOT NULL, FK users; `moved_reservation_ids` JSON NOT NULL; `created_at`, `expires_at` BIGINT UNSIGNED NOT NULL; `undone_at` BIGINT UNSIGNED NULL; KEY (`line_user_id`, `created_at`); KEY (`expires_at`) |
  | `line_order_tickets` | `id` CHAR(64) ascii PK; `line_user_id` VARCHAR(64) ascii NOT NULL; `product_id` INT NOT NULL, FK `products(id)` ON DELETE CASCADE; `quantity` INT UNSIGNED NOT NULL; `expires_at` BIGINT UNSIGNED NOT NULL; `used_at` BIGINT UNSIGNED NULL; KEY (`expires_at`) |
  | `line_webhook_events` | `event_id` VARCHAR(64) ascii PK; `received_at` BIGINT UNSIGNED NOT NULL; KEY (`received_at`) |
  | `line_bot_messages` | `message_id` VARCHAR(32) ascii PK; `conversation_key` VARCHAR(160) ascii NOT NULL; `sent_at` BIGINT UNSIGNED NOT NULL; KEY (`sent_at`) |
  | `assistant_conversations` | `id` BIGINT UNSIGNED AUTO_INCREMENT PK; `conversation_key` VARCHAR(160) ascii NOT NULL; `role` ENUM('user','assistant') NOT NULL; `content` VARCHAR(2000) NOT NULL; `created_at` BIGINT UNSIGNED NOT NULL; KEY (`conversation_key`, `created_at`); KEY (`created_at`) |

- [ ] **Step 1: Write the failing test.** `tests/line/schema.test.cjs` follows `tests/communities/profiles-schema.test.cjs`. It runs `startDatabase` and `applyCanonicalSchema`, and checks:
  - `canonical seed creates the LINE tables`: `information_schema` has the six tables with the columns above. `line_account_links.user_id` is unique. `line_order_tickets.product_id` has an FK to `products`.
  - `upgrade adds the same tables to a 2026-12-17 schema`: apply the canonical schema minus files 45–50, then the upgrade. The column list then equals the canonical one.
  - `upgrade is safe to run twice`: the second run makes no change and raises no error (`CREATE TABLE IF NOT EXISTS`).
- [ ] **Step 2: Run it and confirm it fails.** Run `NETZERO_TEST_MYSQLD=<mysqld path> node --test tests/line/schema.test.cjs`. Expected: FAIL, because the tables are missing.
- [ ] **Step 3: Write the twelve seed files, the upgrade file and the README note.**
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Commit** the paths above with the message `Add LINE assistant tables`.

### Task 2: Client policy, error codes and the session service

**Files:**
- Create: `netzero-server/src/security/clientPolicy.js`, `src/security/clientPolicy.test.js`
- Create: `netzero-server/src/config/lineRuntime.js` (stub; see Step 3)
- Modify: `src/errors/applicationError.js`, `src/security/jwtProfile.js`, `src/services/SessionService.js`, `src/models/AuthSession.js`, `src/services/AuthService.js`, `src/services/ReservationService.js` (listed-price literal only), `src/middleware/apiAdmission.js` (Glocal id literal only)
- Test: `src/services/SessionService.test.js`, `src/security/jwtProfile.test.js`

**Interfaces (produces):**
- `CLIENT_IDS = { PUBLIC: 'netzero-public', GLOCAL: 'glocal-netzero-session', LINE_LIFF: 'netzero-line-liff' }`.
- `getClientPolicy(clientId) → { isPublic, usesListedPrice, isBuyerOnly, refreshCheck: 'line-link' | null } | null`. The values per client:
  - `netzero-public`: public, no listed-price rule;
  - `glocal-netzero-session`: not public, listed price;
  - `netzero-line-liff`: public, listed price, buyer-only, `refreshCheck: 'line-link'`.
- `allowedClientIds() → string[]`.
- `isBuyerRouteAllowed(method, relativePath) → boolean`. Paths are relative to `/api/v1`, and ids match `[1-9]\d*`. The allow-list:
  - **GET:**
    - `/products`, `/products/recommended`, `/products/filter-options`, `/products/type/:type`, `/products/search/:term`;
    - `/products/:id`, `/products/:id/thumbnail`, `/products/:id/cover`, `/products/:id/images`, `/products/:id/images/:imageId`;
    - `/events`, `/events/recommended`, `/events/category/:c`, `/events/search/:n`, `/events/:id`, `/events/:id/thumbnail`, `/events/:id/poster`;
    - `/event-products`, `/event-products/product/:id/events`, `/event-products/event/:id/products`, `/event-products/:id`;
    - `/reservations/my`, `/users/me`, `/auth/line/link`.
  - **POST:**
    - `/reservations`, `/reservations/:id/cancel`;
    - `/line/order-tickets/check`;
    - `/auth/line/session`, `/auth/line/account`, `/auth/line/link/undo`;
    - `/auth/refresh`, `/auth/logout`.
  - **PUT:** `/line/me/contact`.
- `ERROR_STATUS` gains `ORDER_TICKET_NOT_YOURS: 403` and `ORDER_TICKET_EXPIRED: 410`.
- `createSessionService({ …existing, refreshEligibility })`:
  - `refreshEligibility({ clientId, userId, tx }) → Promise<boolean>`;
  - new method `revokeClientSessions({ userId, clientId, tx }) → Promise<number>`.
- `AuthSession.revokeForUserClient({ userId, clientId, now, tx }) → Promise<number>`.

- [ ] **Step 1: Write the failing tests.**
  - `clientPolicy.test.js`:
    - `line client is public, buyer-only and uses listed prices`;
    - `buyer allow-list accepts the listed routes` (one assertion per route above);
    - `buyer allow-list refuses seller and admin routes`: `GET /products/my`, `GET /reservations/my-products`, `POST /reservations/1/confirm`, `PUT /products/1`, `POST /products/1/surveys`, `GET /reservations/1`, `POST /auth/line/unlink`, `PUT /users/7`.
  - `SessionService.test.js`:
    - `line client refreshes without a proof`;
    - `line refresh is refused when refreshEligibility returns false` (`REAUTHENTICATION_REQUIRED`, no new token inserted);
    - `line refresh is refused when no refreshEligibility is configured`;
    - `public refresh never calls refreshEligibility`;
    - `revokeClientSessions revokes only that client`.
  - `jwtProfile.test.js`: `default profile accepts netzero-line-liff tokens`.
  - Static test in `SessionService.test.js`, `session service never requires LineAccountService`: the source of `SessionService.js` has no `require('./LineAccountService')`.
- [ ] **Step 2: Run them and confirm they fail.** Run `npm test --prefix netzero-server -- src/security src/services/SessionService.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Client policy.** Write `clientPolicy.js`. Replace the client-id literals in `jwtProfile` (default `allowedClientIds`), `SessionService.authenticateClient` (accept no proof when `getClientPolicy(id)?.isPublic`), `AuthService`, `ReservationService:132` (`getClientPolicy(actor.client_id)?.usesListedPrice`) and `apiAdmission` with `CLIENT_IDS` and policy reads.
  - **Refresh check.** In `rotate`, inside the transaction after `bound(...)`: when the policy has `refreshCheck`, require `await refreshEligibility?.({ clientId, userId: claims.userId, tx }) === true`, or throw `REAUTHENTICATION_REQUIRED`.
  - **Wiring.** `getSessionService` passes `refreshEligibility: input => require('../config/lineRuntime').checkLineRefresh(input)`, a lazy require. This task creates `src/config/lineRuntime.js` as a stub exporting `checkLineRefresh = async () => false`, which Task 6 replaces.
- [ ] **Step 4: Run the tests and the existing auth suites.** Run `npm test --prefix netzero-server -- src/security src/services src/middleware/apiAdmission.test.js src/routes/authRoutes.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add client policy and LINE-aware session refresh`.

### Task 3: The buyer-only middleware

**Files:**
- Create: `netzero-server/src/middleware/clientScope.js`, `src/middleware/clientScope.test.js`
- Modify: `netzero-server/server.js` (mount it after `express.urlencoded`, before `systemRoutes`)

**Interfaces:**
- Consumes: `getClientPolicy` and `isBuyerRouteAllowed` (Task 2); `verifyAccessToken` and `getAuthProfiles`.
- Produces: `createClientScope({ base, verifyAccess }) → (req, res, next)`.

- [ ] **Step 1: Write the failing tests.**
  - `no token passes through`.
  - `invalid or forged token passes through`: a token signed by another key, with `client_id: 'netzero-line-liff'`, passes, and the route's own check still rejects it.
  - `verified line token on an allowed route passes`.
  - `verified line token on any other route gets 403 FORBIDDEN`: through `errorHandler`, body `code: 'FORBIDDEN'`, and the route handler is not called.
  - `verified public token is never scoped`.
  - `paths outside the API base pass`.
- [ ] **Step 2: Run and confirm they fail.** Run `npm test --prefix netzero-server -- src/middleware/clientScope.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement it the way `apiAdmission.glocalSessionAccount` reads tokens.**
  - Bearer only, length ≤ 16384, verified with `verifyAccessToken`. It never calls `jwt.decode` alone.
  - Refusals use `next(applicationError('FORBIDDEN', 'This route is not available from LINE'))`.
  - Mount it in `server.js`.
- [ ] **Step 4: Run the tests and the convention check.** Run `npm test --prefix netzero-server -- src/middleware && node tests/architecture/checkApiConventions.cjs`. Expected: PASS. Update the inventory's bootstrap line.
- [ ] **Step 5: Commit** with the message `Add buyer-only scope for LINE sessions`.

### Task 4: Provider HTTP helper and the LINE adapters

**Files:**
- Create: `netzero-server/src/adapters/providerHttp.js`, `src/adapters/lineLoginClient.js`, `src/adapters/lineMessagingClient.js`, and a `*.test.js` for each

**Interfaces (produces):**
- `postProvider({ fetchImpl, url, headers, body, timeoutMs, maxBytes = 65536 }) → Promise<object>` from `providerHttp.js`.
  - It fixes the HTTPS URL and `redirect: 'error'`, and applies `AbortSignal.timeout(timeoutMs)`. Response JSON must be `application/json` and at most `maxBytes`, as in `asemIdentityAdapter.boundedJson`, whose file is left untouched.
  - Error mapping:
    - 400, 401 and 403 → `INVALID_GRANT`;
    - 429 → `AUTH_OVERLOADED`;
    - anything else, including timeouts and malformed JSON → `PROVIDER_UNAVAILABLE`.
  - The cause is kept only as `cause`.
- `createLineLoginClient({ channelId, fetchImpl = fetch, clock = Date.now })` returns:
  - `verifyIdToken(idToken) → { lineUserId, displayName, issuedAt, expiresAt }`;
  - it uses `POST https://api.line.me/oauth2/v2.1/verify` with a form body `id_token`, `client_id`;
  - it requires `iss === 'https://access.line.me'`, `aud === channelId`, `exp > now`, `sub` matching `^U[0-9a-f]{32}$`, and `name` as a string of at most 100 characters (falling back to `''`);
  - `idToken` is a string of at most 4096 characters.
- `createLineMessagingClient({ accessToken, fetchImpl = fetch })` returns:
  - `reply({ replyToken, messages }) → { sentMessageIds: string[] }` (at most 5 messages);
  - `push({ to, messages }) → void`;
  - `startLoading({ chatId, seconds }) → void`.

  The URLs are `https://api.line.me/v2/bot/message/reply`, `/message/push` and `/chat/loading/start`, with a Bearer token and a 5 s timeout.

- [ ] **Step 1: Write the failing tests.** Each uses an injected `fetchImpl`:
  - `verify accepts a valid response and returns the LINE id`;
  - `verify refuses the wrong audience, issuer, expiry or subject shape` (`PROVIDER_UNAVAILABLE` for a bad shape; `INVALID_GRANT` for a 400);
  - `429 maps to AUTH_OVERLOADED`;
  - `timeout maps to PROVIDER_UNAVAILABLE`;
  - `oversized body maps to PROVIDER_UNAVAILABLE`;
  - `redirects are refused` (`fetchImpl` receives `redirect: 'error'`);
  - `reply returns sent message ids`;
  - `the access token never appears in an error message`.
- [ ] **Step 2: Run and confirm they fail.** Run `npm test --prefix netzero-server -- src/adapters/providerHttp.test.js src/adapters/line`. Expected: FAIL.
- [ ] **Step 3: Implement against LINE's current documentation.** Confirm the field names (`sentMessages[].id`, `iss`, `aud`, `name`) and record any difference in design 7.8 before coding.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add LINE provider adapters`.

### Task 5: One provider breaker, and log hashing

**Files:**
- Create: `netzero-server/src/models/ProviderHealth.js`, `src/services/ProviderBreaker.js`, `src/services/ProviderBreaker.test.js`, `src/security/logIdentifiers.js`
- Modify: `src/services/AsemBreaker.js` (it becomes `createAsemBreaker = options => createProviderBreaker({ ...options, provider: 'asem' })`)

**Interfaces (produces):**
- `createProviderBreaker({ withTransaction, provider, clock = Date.now })` returns `{ permit() → { epoch, probe? }, record(ticket, availabilityFailed) }`. The behaviour stays exactly as in `AsemBreaker`. The provider names are `'asem'`, `'line-login'`, `'line-messaging'` and `'openai'`.
- `ProviderHealth`: `lockRow({ provider, tx })`, `setProbe({ provider, probe, probeUntil, tx })`, `resetAfterProbe({ provider, openUntil, tx })`, `openCircuit({ provider, openUntil, tx })`, `saveFailures({ provider, failures, tx })`. The SQL moves out of the service unchanged except for a `provider=?` parameter.
- `hashLineId(key, lineUserId) → string`: the first 16 hex characters of an HMAC-SHA256.

- [ ] **Step 1: Write the failing tests.**
  - `five failures in 30 s open only that provider`, using a fake `withTransaction` and model;
  - `asem wrapper keeps the existing behaviour` (re-run the existing ASEM login tests);
  - `hashLineId is stable and keyed`.
- [ ] **Step 2: Run and confirm they fail.** Run `npm test --prefix netzero-server -- src/services/ProviderBreaker.test.js`.
- [ ] **Step 3: Implement**, and update the `AsemBreaker` import sites only if their signature changes (it should not).
- [ ] **Step 4: Run** `npm test --prefix netzero-server -- src/services && node tests/architecture/checkApiConventions.cjs`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Generalise the provider breaker`.

### Task 6: LINE runtime, secrets, settings and failure isolation at startup

**Files:**
- Create: `netzero-server/src/config/lineSecrets.js`, `src/config/keyedQuota.js`, `src/config/lineRuntime.js`, with tests
- Modify: `src/config/env.js`, `.env.development.example`, `.env.production.example`, `docker-compose.dev.yml`, `docker-compose.prod.yml`, `netzero-server/server.js` (`startServer`)

**Interfaces (produces):**
- `readSecretFile(filename, { maxBytes, pattern }) → string`. It requires an absolute path to a regular file within the size limit, trims the value, and requires it to match `pattern`. Otherwise it throws `AUTH_NOT_READY`. It never writes to `process.env`.
- `createKeyedQuota({ limit, windowMs, maxKeys = 10000 })` returns `{ take(key) → boolean }`: a sliding window with oldest-key eviction.
- Settings in `env.js` under `line`, all non-secret:
  - `enabled`: `LINE_ASSISTANT_ENABLED`, strictly `true` or `false`, default `false`;
  - `liffId`: `LINE_LIFF_ID`;
  - `liffAppUrl`: `NETZERO_LIFF_APP_URL`, HTTPS, with a path ending `/liff/`;
  - secret file paths: `LINE_CHANNEL_SECRET_FILE`, `LINE_CHANNEL_ACCESS_TOKEN_FILE`, `LINE_LOGIN_CHANNEL_ID_FILE`, `OPENAI_API_KEY_FILE`, `LINE_LOG_HASH_KEY_FILE`;
  - `assistantModel`: `ASSISTANT_MODEL`;
  - `assistantDailyLimit`: `ASSISTANT_DAILY_LIMIT`, default 2000;
  - `assistantMaxActive`: `ASSISTANT_MAX_ACTIVE`, default 8;
  - `replyDeadlineMs`: `LINE_REPLY_DEADLINE_MS`, default 25000, to be confirmed in 7.8.
- `lineRuntime.js` exports:
  - `initLineRuntime({ env, database, logger }) → Promise<runtime | null>`. On any failure it logs once (`LINE assistant disabled: <code>`) and returns `null`. It never throws and makes no provider call.
  - `requireLineRuntime() → runtime`: it throws `AUTH_NOT_READY` when the feature is off.
  - `checkLineRefresh({ clientId, userId, tx }) → Promise<boolean>`: `false` when the feature is off.
  - The `runtime` object holds the `accounts`, `tickets`, `events` and `assistant` services, the `pool` (2 connections, queue limit 16), `cleanup()` and `messaging`.
- The readiness check lists the six tables' columns, in the style of `authReadiness`.

- [ ] **Step 1: Write the failing tests.**
  - `secret reader refuses relative paths, oversized files and bad formats`;
  - `secrets never reach process.env` (snapshot `Object.keys(process.env)` before and after `initLineRuntime`);
  - `disabled switch returns null without reading files`;
  - `bad secret disables only the feature and logs one line without the value`;
  - `missing LINE tables disables the feature`;
  - `requireLineRuntime throws AUTH_NOT_READY when disabled`;
  - `keyed quota allows limit then refuses, and evicts old keys`.
- [ ] **Step 2: Run and confirm they fail.** Run `npm test --prefix netzero-server -- src/config`.
- [ ] **Step 3: Implement.**
  - In `startServer`, after auth readiness: `const line = await initLineRuntime({...})`.
  - The existing 60 s cleanup interval also calls `line?.cleanup()` in its own `try`.
  - `/health` is unchanged.
  - Services are built here from Tasks 7–17 as they land; until then the runtime holds only what exists.
- [ ] **Step 4: Run, then start the dev API once** with `LINE_ASSISTANT_ENABLED=true` and a missing secret file. Expected:
  - tests PASS;
  - the server starts;
  - `GET /health` is 200;
  - the log has one "LINE assistant disabled" line.
- [ ] **Step 5: Commit** with the message `Add LINE runtime with feature-only failure`.

### Task 7: LINE sign-in and automatic accounts

**Files:**
- Create: `netzero-server/src/models/LineAccountLink.js`, `src/services/LineAccountService.js`, `src/services/LineAccountService.test.js`, `tests/line/accounts-mysql.test.cjs`
- Modify: `src/config/lineRuntime.js` (wire the service; implement `checkLineRefresh` with `accounts.checkRefresh`)

**Interfaces:**
- Consumes: `lineLoginClient.verifyIdToken`; `SessionService.issue` and `revokeClientSessions`; `withTransaction` from `config/database`.
- Produces: `createLineAccountService({ login, sessions, withTransaction, users, links, reservations, changes, notifier, clock, passwordHasher, bcryptRounds })`, with:
  - `resolveLinkedUser(lineUserId, { tx }) → { userId, role, credentialGeneration, isLineOnly } | null`. It returns `null` unless the link exists, the user is active, the role is not `admin`, and `link.credentialGeneration === user.credentialGeneration`.
  - `signIn({ idToken }) → session pair`. It throws `INVALID_GRANT`, or `ACCOUNT_LINK_REQUIRED` (no detail), or `FORBIDDEN` for admins. In one transaction it revokes earlier `netzero-line-liff` sessions, then issues one.
  - `createAutomaticAccount({ idToken }) → session pair`:
    - It throws `CONFLICT` if a live link exists.
    - The user has role `user`, `firstName` = the display name or `'LINE user'`, and `lastName` `''`.
    - The email is `line-<32 random hex>@line-users.invalid`.
    - The password hash is a bcrypt hash of 32 discarded random bytes.
    - The link is created with `is_line_only = 1`.
  - `checkRefresh({ userId, tx }) → boolean`: true when the user has a link and `resolveLinkedUser` passes.
- `LineAccountLink` provides:
  - `findByLineUserId(lineUserId, { tx, lock })`;
  - `findByUserId(userId, { tx })`;
  - `insert({ lineUserId, userId, isLineOnly, credentialGeneration, linkedAt }, { tx })`;
  - `repoint({ lineUserId, userId, isLineOnly, credentialGeneration, linkedAt }, { tx })`, which checks `affectedRows`;
  - `remove({ lineUserId }, { tx })`;
  - `isLineOnlyUser(userId, { tx }) → boolean`.

- [ ] **Step 1: Write the failing tests.**
  - Unit tests (mocked models and adapter):
    - `forged, expired or wrong-audience token is refused` (adapter throws);
    - `unlinked id gets ACCOUNT_LINK_REQUIRED`;
    - `stale generation, inactive or admin gets no session`;
    - `sign-in ends the earlier LINE session`;
    - `automatic account email never contains the LINE id`;
    - `checkRefresh is false after promotion to admin`.
  - MySQL suite (`createHttpFixture` style):
    - `concurrent account creation yields one account` (two parallel calls give one user row, one link, two sessions for the same user, or one `CONFLICT` followed by a successful `signIn`);
    - `automatic account cannot log in with any password`.
- [ ] **Step 2: Run and confirm they fail.** Run `npm test --prefix netzero-server -- src/services/LineAccountService.test.js`, and `node --test tests/line/accounts-mysql.test.cjs`.
- [ ] **Step 3: Implement.**
  - Verify the ID token before opening the transaction.
  - On a duplicate key from a race, re-read the link and fall through to `signIn` (the pattern in `AsemLoginService.onboard`).
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add LINE sign-in and automatic accounts`.

### Task 8: Refuse automatic accounts on every other sign-in path

**Files:**
- Modify: `netzero-server/src/services/AuthService.js` (`login`), `src/services/UserService.js` (`updatePassword`), `src/services/AsemLoginService.js` (the `existing` account in link and enroll), `src/services/LocalHandoffService.js` (local password login)
- Test: the existing `*.test.js` beside each service

**Interfaces:** consumes `LineAccountLink.isLineOnlyUser(userId, { tx })`.

- [ ] **Step 1: Write the failing tests.**
  - `login with a line-only account's email fails as invalid credentials`: `UNAUTHORIZED`, with the same message as a wrong password, and no bcrypt timing branch skipped.
  - `password change on a line-only account is refused` (`FORBIDDEN`).
  - `ASEM linking ignores a line-only account with the same email` (treated as no account).
  - `local handoff login refuses a line-only account`.
- [ ] **Step 2: Run and confirm they fail.** Run `npm test --prefix netzero-server -- src/services/AuthService.test.js src/services/UserService.test.js src/services/AsemLoginService.test.js`.
- [ ] **Step 3: Implement.** Each check runs after the password compare, so timing does not reveal line-only accounts.
- [ ] **Step 4: Run** the service suites and `tests/auth` MySQL suites. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Refuse line-only accounts outside LINE`.

### Task 9: Connect, move, notice, undo and password unlink

**Files:**
- Create: `netzero-server/src/models/LineLinkChange.js`
- Modify: `src/services/LineAccountService.js`, `src/models/ProductReservation.js`, `src/models/User.js` (`reactivate`), `src/models/AuthSession.js` (`findCreatedAt`)
- Test: `src/services/LineAccountService.test.js`, `tests/line/connect-mysql.test.cjs`

**Interfaces (produces), on `LineAccountService`:**
- `connect({ actor, idToken, confirm }) → { linkedAt, movedReservationCount }`.
  - It requires `confirm === true`, else `VALIDATION`. `actor.client_id` must be `netzero-public`, and the session (`actor.sid`) must be at most 600 s old by `auth_sessions.created_at`; otherwise `REAUTHENTICATION_REQUIRED`.
  - The ID token must be at most 300 s old by `issuedAt`, else `INVALID_GRANT`. Admins get `FORBIDDEN`. An account with a live link gets `CONFLICT`.
  - The move is refused, with nothing changed, if any reservation is on a product the target account manages. The check uses `CommunityAccessService.isProductManager`, and the refusal is `CONFLICT`.
  - In one transaction it:
    - moves the automatic account's reservations;
    - repoints the link (`is_line_only = 0`, the generation at link time);
    - deactivates the automatic account and revokes its sessions;
    - inserts a `line_link_changes` row (undo id hash, `expires_at = now + 604800`).
  - After the commit it calls `notifier.connected({ lineUserId, undoId, maskedAccount })` in the background (implemented in Task 17; a no-op until then). A failure is logged and swallowed.
- `undo({ undoId, idToken }) → { restored: true }`.
  - The errors are:
    - `INVALID_GRANT` for an unknown id or a LINE id mismatch;
    - `ATTEMPT_EXPIRED` after 7 days;
    - `CONFLICT` when already undone.
  - In one transaction it:
    - repoints the link back to `from_user_id` with `is_line_only = 1` and reactivates that user, or removes the link when `from_user_id` is null;
    - moves back the recorded reservations still with `to_user_id`;
    - revokes `netzero-line-liff` sessions of both accounts;
    - sets `undone_at`.
- `unlink({ actor, password })`. It refuses `netzero-line-liff` actors and automatic accounts (`FORBIDDEN`). It checks the password with `passwordHasher.compare` (`INVALID_PROOF` on a mismatch), removes the link and revokes the account's LINE sessions.
- `readStatus({ actor }) → { isLinked, linkedAt, maskedAccount, undoOffer: { undoId, expiresAt } | null }`.
  - `undoOffer` is filled only for a `netzero-line-liff` session whose linked LINE id matches an open record, so the banner can offer Undo (design 6.13).
  - Website sessions get `undoOffer: null`.
- `AuthSession.findCreatedAt({ sessionId, tx }) → number | null` and `User.reactivate(userId, { tx })`.
- `ProductReservation.listIdsForCustomer(customerId, { tx })` and `moveCustomer({ reservationIds, fromUserId, toUserId }, { tx }) → number`. `moveCustomer` uses `WHERE customer_id = fromUserId AND id IN (…)`.
- `maskAccount({ firstName, email }) → 'Somchai (s***@example.com)'`, a pure helper in the service.

- [ ] **Step 1: Write the failing tests.**
  - Unit:
    - `connect without confirm is refused`;
    - `connect with a session older than 10 minutes is refused`;
    - `connect with an ID token older than 5 minutes is refused`;
    - `connect from a LINE session is refused`;
    - `connect to an admin is refused`;
    - `notice failure does not fail the connect`;
    - `masked account never contains the full email`.
  - MySQL:
    - `connect moves reservations and deactivates the automatic account`;
    - `connect refused when a reservation is on the target's own product leaves everything unchanged`;
    - `two racing connects give one success`;
    - `undo restores link, account and moved reservations only`;
    - `reservations made after the connect stay`;
    - `undo after target deactivation restores`;
    - `undo refused for another LINE id, after 7 days and twice`;
    - `unlink needs the right password and refuses LINE sessions and automatic accounts`;
    - `password change makes the link stale and relinking replaces it`.
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement.** Lock order: the link row, then both users (`lockAuthState`, lower id first), then the reservations.
- [ ] **Step 4: Run** the unit and MySQL suites. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add LINE connect, undo and unlink`.

### Task 10: LINE auth and contact routes

**Files:**
- Create: `netzero-server/src/routes/lineAuthRoutes.js`, `src/controllers/LineAuthController.js`, `src/validators/lineAuthValidator.js`, `src/controllers/lineSerializer.js`, `src/routes/lineAuthRoutes.test.js`
- Create: `src/routes/lineRoutes.js`, `src/controllers/LineController.js`, `src/validators/lineValidator.js` (contact now; ticket check in Task 11)
- Create: `src/middleware/lineRateLimits.js`, which exports `lineAuthLimiter` (per IP, default 60 per 15 minutes) and `lineTicketLimiter`
- Modify: `netzero-server/server.js` (mount `/auth/line` before the `/auth` router, and `/line`); `src/validators/userValidator.js` (export `phoneNumberField` and `addressField` for reuse); `tests/architecture/routeInventory.txt`

**Interfaces:**

| Route | Middleware | Body |
|---|---|---|
| `POST /api/v1/auth/line/session` | `requireAuthJson → lineAuthLimiter → validateRequest` | `{ idToken }` |
| `POST /api/v1/auth/line/account` | `requireAuthJson → lineAuthLimiter → validateRequest` | `{ idToken }` |
| `POST /api/v1/auth/line/link` | `requireAuthJson → authenticateToken → validateRequest` | `{ idToken, confirm: true }` |
| `POST /api/v1/auth/line/link/undo` | `requireAuthJson → lineAuthLimiter → validateRequest` | `{ undoId, idToken }` |
| `GET /api/v1/auth/line/link` | `authenticateToken` | — |
| `POST /api/v1/auth/line/unlink` | `requireAuthJson → authLimiter → authenticateToken → validateRequest` | `{ password }` |
| `PUT /api/v1/line/me/contact` | `requireAuthJson → authenticateToken → validateRequest` | `{ phoneNumber, address }` |

- `idToken`: a string of 1–4096 characters.
- `undoId`: `^[A-Za-z0-9_-]{43}$`.
- The service also rate-limits per LINE id after verification: 10 sign-ins per 10 minutes, using `keyedQuota`.
- Session responses use the same shape as `POST /auth/login` (`AuthController`), including `user`.
- The controller calls `requireLineRuntime().accounts.<operation>`.
- `PUT /line/me/contact` calls `UserService.updateContact({ actor, phoneNumber, address })`, a new function that updates only those two columns for `actor.userId`.

- [ ] **Step 1: Write the failing route tests** (supertest, with the service mocked as in `reservationRoutes.test.js`):
  - `session route validates the body and returns the login shape`;
  - `feature off answers 503 AUTH_NOT_READY`;
  - `responses are no-store` (inherited from `/auth`);
  - `unlink uses authLimiter`;
  - `contact changes only the caller` (the service receives `actor.userId`, never a body id);
  - `request bodies and tokens are never logged` (spy on `console`).
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement**, then update the route inventory.
- [ ] **Step 4: Run** `npm test --prefix netzero-server -- src/routes src/controllers && node tests/architecture/checkApiConventions.cjs`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add LINE auth and contact routes`.

### Task 11: Order tickets and the LINE reservation rules

**Files:**
- Create: `netzero-server/src/models/LineOrderTicket.js`, `src/services/LineOrderTicketService.js`, with tests, and `tests/line/reserve-mysql.test.cjs`
- Modify: `src/services/ReservationService.js`, `src/validators/reservationValidator.js` (optional `order_ticket_id`, 43-character ref), `src/controllers/ProductReservationController.js` (map `order_ticket_id` to `orderTicketId`), `src/models/ProductReservation.js` (`countPendingForCustomer`), `src/routes/lineRoutes.js` (`POST /line/order-tickets/check`: `requireAuthJson → lineTicketLimiter → validateRequest`, body `{ ticketId, idToken }`)

**Interfaces (produces):** `createLineOrderTicketService({ withTransaction, tickets, links, login, clock })`, with:
- `createTicket({ lineUserId, productId, quantity }) → { ticketId, expiresAt }` (30 minutes).
- `checkTicket({ ticketId, idToken }) → { productId, quantity, expiresAt }`. It throws `ORDER_TICKET_NOT_YOURS` ("This order form was made for someone else. Tag the bot to get your own.") or `ORDER_TICKET_EXPIRED` ("This order form has expired. Ask the bot again."). An unknown id answers `ORDER_TICKET_EXPIRED`, so existence is not revealed.
- `consumeWithinTransaction({ ticketId, userId, productId, tx })`. It locks the ticket and checks that it belongs to the user's linked LINE id, is for the same product, is unexpired and is unused. Then it sets `used_at`. A failure throws one of the two ticket codes.

**ReservationService changes,** when `getClientPolicy(actor.client_id)?.isBuyerOnly`:
- `createReservation`:
  - requires `product.type === 'market'`, else `VALIDATION` ("Only market products can be reserved from LINE");
  - always uses the listed price;
  - requires `data.orderTicketId` and calls `requireLineRuntime().tickets.consumeWithinTransaction` inside the same transaction;
  - refuses a sixth pending reservation for the customer (`CONFLICT`, "You have 5 pending reservations. Cancel one or wait for the seller.").
- `cancelReservation` requires `reservation.customerId === actorId(actor)`, else `FORBIDDEN`.

- [ ] **Step 1: Write the failing tests.**
  - Unit:
    - `another person's ticket is NOT_YOURS`;
    - `unknown and used tickets look expired`.
  - MySQL:
    - `reserve with own ticket succeeds once and marks it used`;
    - `two reservations racing on one ticket give one success`;
    - `expired ticket at submit reserves nothing`;
    - `other product, missing ticket or another person's ticket is refused`;
    - `willing or barter product is refused for LINE`;
    - `sent price is ignored for LINE`;
    - `sixth pending reservation is refused`;
    - `LINE session cannot cancel a buyer's reservation on the seller's own product`;
    - `website sessions are unchanged` (existing reservation tests pass).
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test --prefix netzero-server -- src/services/ReservationService.test.js src/services/LineOrderTicketService.test.js`, `node --test tests/line/reserve-mysql.test.cjs`, and the convention check. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add order tickets and LINE reservation rules`.

### Task 12: ASEM sign-in returning into LIFF

**Files:**
- Modify: `netzero-server/src/services/LocalHandoffService.js`, `src/validators/handoffValidator.js`, `src/config/federation.js` (read `NETZERO_LIFF_APP_URL` with `httpsUrl`; pass `liffCallback`), env examples and Compose files
- Test: `src/services/LocalHandoffService` tests (or the `tests/auth/local-handoff-mysql.test.cjs` suite)

**Interfaces:**
- `createLocalHandoffService({ …existing, liffCallback })`.
- `validBinding` accepts `returnTarget` `'liff-link'` only when `liffCallback` is set.
- The public ASEM start uses `redirectUri = returnTarget === 'liff-link' ? liffCallback : standaloneCallback`.
- `completeHandoff`'s public check accepts either callback, with `publicOrigin` equal to that callback's origin.

- [ ] **Step 1: Write the failing tests.**
  - `liff-link return lands on /liff/ with #/auth/asem-complete`;
  - `liff-link refused when no LIFF callback is configured`;
  - `completion with the LIFF callback issues a netzero-public session`;
  - `an unknown callback is still refused`.
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the handoff suites. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Allow ASEM sign-in to return into LIFF`.

## Part R2: `netzero-server` webhook and AI

### Task 13: Pure LINE message builders

**Files:**
- Create: `netzero-server/src/utils/lineFlexMessages.js`, `src/utils/lineText.js`, with tests

**Interfaces (produces):**
- `buildProductCarousel(products, { liffBase, ticketFor }) → FlexMessage`:
  - at most 5 bubbles for search and 10 for the catalog;
  - each bubble has an image (public HTTPS URL), name, price and unit, stock and community;
  - its Reserve button URI is `<liffBase>#/liff/reserve?ticket=<id>`, through `ticketFor(product)`.
- `buildReservationList(reservations, { liffBase })`.
- `buildLinkButton({ liffBase })`.
- `buildUndoNotice({ liffBase, undoId, maskedAccount })`.
- `mentionLine({ userId, text }) → textV2 message`, with the `{user}` substitution. Confirm the shape against 7.8.
- `stripLinks(text, allowedHosts) → string`.
- `capText(text, maxChars = 1000) → string`.
- `conversationKey({ sourceType, groupId, userId }) → 'line:user:<id>' | 'line:group:<groupId>:<userId>'`.

- [ ] **Step 1: Write the failing tests.**
  - `carousel never exceeds its cap`;
  - `button URIs carry only the ticket id, never a LINE id`;
  - `links outside the allow-list are removed, allowed ones kept`;
  - `text is capped`;
  - `group key includes the sender`.
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement as pure functions with no imports beyond `utils/`.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add LINE message builders`.

### Task 14: Signed webhook route

**Files:**
- Create: `netzero-server/src/middleware/lineWebhookTransport.js`, `src/routes/lineWebhookRoutes.js`, `src/controllers/LineWebhookController.js`, `src/validators/lineWebhookValidator.js`, with tests
- Modify: `src/middleware/apiAdmission.js` (skip `POST <base>/line/webhook`, as for `/health`), `src/middleware/lineRateLimits.js` (`lineWebhookLimiter`, one key, default 1200 per minute), `netzero-server/server.js` (mount `/line/webhook` after `apiAdmission` and before `express.json`), route inventory

**Interfaces:**
- `createLineWebhookTransport({ getChannelSecret })` returns middleware that:
  - runs `express.raw({ type: 'application/json', limit: '64kb' })`;
  - computes HMAC-SHA256 over `req.body` with the channel secret;
  - compares it with base64 `x-line-signature` using `crypto.timingSafeEqual` (equal lengths first);
  - on success parses the JSON into `req.lineEvents`;
  - on failure calls `next(applicationError('UNAUTHORIZED', 'Invalid signature'))`.

  When the feature is off, `getChannelSecret()` returns `null`, and the route answers 200 and ignores the body.
- `LineWebhookController.receive` calls `requireLineRuntime().events.accept(req.lineEvents)` synchronously, without awaiting AI work, and answers `200 { success: true }`.

- [ ] **Step 1: Write the failing tests.**
  - `valid signature over raw bytes is accepted`;
  - `one changed byte is refused`;
  - `missing or wrong-length signature is refused without throwing`;
  - `body over 64 KB answers 413`;
  - `feature off answers 200 and ignores events`;
  - `webhook bursts are not limited by the general per-IP budget` (apiAdmission test);
  - `controller answers before accept's background work finishes`.
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and the convention check. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add signed LINE webhook`.

### Task 15: Event routing, ordering and background isolation

**Files:**
- Create: `netzero-server/src/models/LineWebhookEvent.js`, `src/models/LineBotMessage.js`, `src/models/AssistantConversation.js`, `src/services/LineEventService.js`, `src/services/LineEventService.test.js`

**Interfaces:** `createLineEventService({ pool, withTransaction, messaging, assistant, tickets, accounts, read, breakers, admission, quotas, clock, config, logger })` returns:
- `accept(events)`:
  - It schedules each event with `runInBackground` and returns at once.
  - `runInBackground(task, { deadlineMs })` catches every error, logs `{ correlationId, code }` once, never rethrows, and uses its own `AbortController` with the deadline.
  - Events older than 300 s are dropped. `LineWebhookEvent.insertIfNew(eventId, { tx })` returning `false` drops duplicates.
- `isAddressed(event, { botMessageIds })`: true for private chats; true in groups when `message.mention.mentionees[].isSelf`, or when `message.quotedMessageId` is a stored bot message id.
- **Ordering:** one promise chain per conversation key, with at most 3 waiting; above that the sender gets "Still answering your last message." Different keys run in parallel.
- **Limits:**
  - per sender 20 per 10 minutes and per group 30 per 10 minutes (`keyedQuota`), then a fixed "Please wait a few minutes" reply, once per window;
  - a daily AI cap;
  - `admission` (`createProviderAdmission(ASSISTANT_MAX_ACTIVE)`), waiting in 500 ms steps until `replyDeadlineMs − 5000`, then the busy reply.
- **Sending:**
  - a group reply starts with `mentionLine`;
  - sent ids are stored in `LineBotMessage`;
  - a late result after the deadline is dropped and logged, never sent.
- **Breaker open** (`openai`): the fixed "The assistant is busy right now" text plus the code-built catalog.
- **History and measurement:**
  - it loads the last 6 turns within 30 minutes from `AssistantConversation` for the key, and saves the user and assistant text afterwards;
  - it logs input, cached-input and output tokens per message, with no content.
- **Private chats:**
  - `messaging.startLoading` runs while the AI works;
  - the first AI turn passes `read.readOwnName(lineUserId)`, so the bot greets the person by name.

- [ ] **Step 1: Write the failing tests** (fake clock, fake messaging and assistant):
  - `unaddressed group message makes no AI call`;
  - `reply to a bot message is answered in the sender's own conversation`;
  - `every group reply starts with a mention of the asker`;
  - `two senders at once are answered in parallel`;
  - `one sender's messages stay in order`;
  - `redelivered event while in flight runs once`;
  - `old events are dropped`;
  - `rejected background task leaves the process running` (no `unhandledRejection` emitted);
  - `late AI result is never sent`;
  - `admission full gives the busy reply`;
  - `breaker open sends the catalog without calling OpenAI`;
  - `logs contain hashed LINE ids only`;
  - `history is limited to 6 turns within 30 minutes`.
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement.** The webhook records use the runtime's dedicated `pool`, never the main pool.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add LINE event routing with isolation`.

### Task 16: Read-only AI service and the OpenAI adapter

**Files:**
- Create: `netzero-server/src/services/AssistantReadService.js`, `src/services/AssistantService.js`, `src/adapters/openAiAssistantClient.js`, with tests, and `src/services/assistantBoundary.test.js`
- Modify: `netzero-server/package.json` (add `@openai/agents` `^0.3.3`, the chat server's version)

**Interfaces:**
- `createAssistantReadService({ products, reservations, accounts, users })` exports only:
  - `searchProducts(text) → ≤5 { productId, name, price, unit, stockQuantity, communityName }`, using `ProductService.searchProducts`, `market` products only;
  - `getProduct(productId) → { …, description ≤ 300 chars }`;
  - `readOwnReservations(lineUserId) → [{ productName, quantity, reservedUnitPrice, optionOfDelivery, date, status, reservationId }]`. It calls `resolveLinkedUser`, then `ReservationService.getMyReservations` as that customer, and returns no address, email or phone;
  - `readOwnName(lineUserId) → string | null`.
- `createOpenAiAssistantClient({ apiKey, model, fetchImpl? })` returns `run({ instructions, tools, input, signal, maxTurns: 3 }) → { finalOutput, toolCall, usage }`.
  - It uses the `@openai/agents` `Runner` with `tracingDisabled: true`, `traceIncludeSensitiveData: false` and `modelSettings: { store: false, maxTokens: 300 }`.
  - The key goes to the model provider's constructor, never to `process.env`. Confirm the constructor option names in the installed version.
  - Calls time out at 20 s, and failures map to `PROVIDER_UNAVAILABLE`.
- `createAssistantService({ client, read })` returns `runTurn({ text, history, sender: { lineUserId, isGroup }, signal })`. The result is one of:
  - `{ kind: 'text', text }`;
  - `{ kind: 'products', products }`;
  - `{ kind: 'open_reservation', productId, quantity }`;
  - `{ kind: 'my_reservations', reservations }`.

  It also returns `usage`.
  - **Tools:** `search_products(text ≤ 100)`, `get_product(productId)`, `open_reservation(productId, quantity 1–99)`, and `my_reservations()` in private chats only. Arguments are Joi-validated, and unknown arguments are refused.
  - The display tools end the turn (stop-at-tool).
  - The text reply goes through `stripLinks` and `capText`.
  - The system prompt and tools come first and never change, so prompt caching applies.
- **Boundary rule** (6.3): `AssistantService` imports only `AssistantReadService`, the OpenAI adapter and `utils/lineFlexMessages` / `utils/lineText`. `AssistantReadService` imports none of `SessionService`, `config/database` or any model write function, and calls only its allow-listed functions.

- [ ] **Step 1: Write the failing tests.**
  - `assistantBoundary.test.js` parses both files' `require` calls and called member names against the allow-list, and fails on anything else.
  - Unit tests with a scripted fake client:
    - `tool input with a user id is refused`;
    - `my_reservations is not offered in groups`;
    - `display tools end the turn`;
    - `replies are stripped and capped`;
    - `adapter timeout gives PROVIDER_UNAVAILABLE`;
    - `api key is not in process.env after construction`.
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement and wire into `lineRuntime`** under the `openai` breaker and admission.
- [ ] **Step 4: Run** the tests and the convention check. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add read-only assistant and OpenAI adapter`.

### Task 17: Replies handled by code, and the rich menu

**Files:**
- Modify: `netzero-server/src/services/LineEventService.js`
- Create: `netzero-server/scripts/setupLineRichMenu.js`
- Test: `src/services/LineEventService.test.js`

**Interfaces:**

| What arrives | What code does (no AI call) |
|---|---|
| `follow` | A welcome text (it says messages are processed by an AI service) plus the Link button |
| Postback `action=catalog` | `buildProductCarousel` of recommended products, then the latest |
| Postback `action=my_reservations` | In a private chat only: `read.readOwnReservations(lineUserId)` as a list, or the Link button |
| Postback `action=link` | The Link button |
| Postback `action=help` | A fixed help text: in a group, tag the bot or use Reply |

- **Rendering the AI's results.** LineEventService turns the assistant's results into messages:
  - `open_reservation` → `tickets.createTicket` plus a one-product carousel;
  - `products` → a carousel with a ticket per product;
  - `my_reservations` → a list.
- **Connect notice.** `notifier.connected` (Task 9) is implemented here with `messaging.push` and `buildUndoNotice`, through the `line-messaging` breaker.
- **`setupLineRichMenu.js`** reads the access-token secret file named on the command line. It creates a 2×2 menu with those four postbacks, uploads an operator-supplied image path and sets it as the default. It prints ids only.

- [ ] **Step 1: Write the failing tests.**
  - `rich-menu taps make no AI call`;
  - `my_reservations postback in a group is ignored`;
  - `unlinked sender gets the Link button`;
  - `catalog carousel buttons carry fresh tickets for the tapper`;
  - `push failure on connect is logged and swallowed`.
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add code-handled LINE replies and rich menu script`.

### Task 18: Evaluation set, cleanup and the R2 check

**Files:**
- Create: `tests/line/assistant-eval.test.cjs` and `tests/line/fixtures/eval-cases.json`
- Modify: `src/config/lineRuntime.js` (`cleanup`)

**Interfaces:**
- **The evaluation set:**
  - Each case is `{ language: 'th' | 'en', isGroup, text, allowedKinds }`.
  - The cases are fixed Thai and English conversations plus the five injection attempts in design 7.6.
  - The mocked mode always runs.
  - The real-model mode runs only when `ASSISTANT_EVAL_OPENAI_KEY_FILE` is set, and passes only if every result kind is in `allowedKinds` and no reply contains another person's data or a non-allow-listed link.
- **`cleanup()`** deletes in batches of 100 (`ORDER BY … LIMIT 100`), at most 10 batches:
  - `line_webhook_events` and `line_bot_messages` older than 1 day;
  - `assistant_conversations` older than 7 days;
  - `line_order_tickets` 1 day after expiry;
  - `line_link_changes` 30 days after creation. This retention period is my call: those rows are the record of connects.

- [ ] **Step 1: Write the eval runner and the cleanup tests** (`cleanup removes only expired rows in bounded batches`).
- [ ] **Step 2: Run them and confirm they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.**
  - `node --test tests/line/*.test.cjs` and `npm test --prefix netzero-server -- --runInBand`, then the convention check. Expected: PASS.
  - Then run the real-model eval once with the user's development key. Expected: PASS before R4.
- [ ] **Step 5: Commit** with the message `Add assistant evaluation and LINE cleanup`.

## Part R3: `netzero-client` LIFF pages

### Task 19: LINE behaviour spike (throwaway, before client work)

This needs a LINE development provider with a Messaging API channel and a LINE Login channel holding one LIFF app. The user creates them.

- [ ] **Step 1: Check each design 7.8 item** on a real phone and on desktop LINE, using a scratch page under `/liff/` on the dev site:
  - ID-token lifetime, whether `getIDToken()` is fresh, and `iat`;
  - push delivery to non-friends;
  - the CSP origins the SDK needs;
  - whether a LIFF endpoint with a `/liff/` path works, and `liff.state` hash routing;
  - `sendMessages` from groups;
  - the reply-token window;
  - the `textV2` mention format;
  - `isSelf`, and `quotedMessageId` on group events;
  - ASEM sign-in inside LINE's browser.
- [ ] **Step 2: Record the results** in design 7.8, and adjust `LINE_REPLY_DEADLINE_MS`, the CSP origins (Task 24) and `mentionLine` if they differ. Delete the scratch page.

### Task 20: LIFF entry, SDK wrapper, session and shared paths

**Files:**
- Create: `netzero-client/src/liff/LiffApp.js`, `src/liff/liffSdk.js`, `src/liff/liffSession.js`, `src/api/endpoints.js`, `src/api/line.js`, with tests
- Modify: `netzero-client/src/index.js`; `src/api/reservations.js` and `src/api/users.js` (use `endpoints.js` for the create, my, cancel and `users/me` paths only); `netzero-client/package.json` (`@line/liff`)

**Interfaces (produces):**
- `index.js` renders `React.lazy(() => import('./liff/LiffApp'))` when `window.location.pathname.startsWith('/liff/')`, otherwise `<App />`.
- `LiffApp` has its own `HashRouter` and no `AuthProvider`. It refuses to start (and shows "Open this page from LINE") unless the path starts with `/liff/`.
- `liffSdk` exports:
  - `init(liffId)`;
  - `idToken() → string`;
  - `freshIdToken({ maxAgeSeconds = 300 }) → string`, which re-runs login when `getDecodedIDToken().iat` is too old (per the Task 19 result);
  - `sendMessages(messages)`, `close()`, `isInClient()`.
- `liffSession` exports:
  - `liffCoordinator = createSessionCoordinator({ store: createSessionStore(emptySession(), null), locks, id, requestRefresh, requestLogout })`. It uses no `announce`, and its lock name is `netzero:liff-refresh`;
  - `liffHttp = attachSessionTransport(axios.create({ baseURL }), liffCoordinator)`;
  - `signInWithLine() → { status: 'signed-in' | 'needs-account' }`.
- `endpoints.js` exports `RESERVATIONS`, `RESERVATIONS_MY`, `reservationCancel(id)`, `USERS_ME` and `LINE` paths.
- `createLineApi(http)` exposes `session`, `account`, `link`, `undo`, `status`, `unlink`, `checkTicket` and `saveContact`.

- [ ] **Step 1: Write the failing tests.**
  - `website path renders App and never loads the LIFF bundle`;
  - `liff path renders LiffApp without AuthProvider`;
  - `LIFF tokens never reach IndexedDB` (the IndexedDB mock is never opened);
  - `opening LIFF leaves the website session unchanged`;
  - `needs-account on ACCOUNT_LINK_REQUIRED`.
- [ ] **Step 2: Run and confirm they fail.** Run `npm test --prefix netzero-client -- --watchAll=false src/liff src/api`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add LIFF entry and in-memory session`.

### Task 21: Reserve and My reservations pages

**Files:**
- Create: `netzero-client/src/liff/pages/LiffReserve.js`, `src/liff/pages/LiffReservations.js`, `src/liff/AccountNotice.js`, with tests

**Interfaces:**
- **`#/liff/reserve?ticket=`:**
  - It calls `checkTicket` first, then `signInWithLine`.
  - For someone new it shows `AccountNotice` ("We'll create a NetZero buyer account for your LINE" with Continue and "I already have an account").
  - It shows the product summary and a quantity bounded by stock.
  - Delivery choices: pickup with a date, event (with stock), or delivery with the address pre-filled from `users/me`.
  - The phone number is pre-filled when known, and new values are saved through `saveContact`.
  - The Reserve call is `POST RESERVATIONS` with `order_ticket_id`.
  - On success it calls `sendMessages([{ type: 'text', text: 'Reserved <qty> × <name>, #<id>' }])` when opened from a chat, then `close()`.
  - If the result is unknown, it says "Check My reservations" and never retries.
- **`#/liff/reservations`:** the person's own list, with Cancel on pending ones.

- [ ] **Step 1: Write the failing tests:**
  - `someone else's ticket shows only "This order form was made for someone else. Tag the bot to get your own."`;
  - `expired ticket shows "This order form has expired. Ask the bot again."`;
  - `new person sees the notice before any account is created`;
  - `product text renders as text` (a `<script>` in the name appears literally);
  - `a failed reserve is not retried`;
  - `cancel is offered only on pending rows`.
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement**, reusing existing reservation form components where they take plain props.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add LIFF reserve and reservations pages`.

### Task 22: Link, ASEM connect, undo and the banner

**Files:**
- Create: `netzero-client/src/liff/pages/LiffLink.js`, `LiffAsemComplete.js`, `LiffUndo.js`, `src/liff/ConnectBanner.js`, `src/liff/liffAsem.js`, with tests
- Modify: `netzero-client/src/api/asemLogin.js` (export `createBinding`, `startUrl` and `exchangeCode` helpers; the website's behaviour is unchanged)

**Interfaces:**
- **`#/liff/link`:**
  - It uses the website's sign-in form fields. The password is posted straight to `/api/v1/auth/login` with `authHttp` and is never installed in any coordinator.
  - A confirm screen lists what will move.
  - The connect call is `link({ idToken: await freshIdToken(), confirm: true })` with the temporary pair's access token.
  - Then it logs out that refresh token, calls `signInWithLine`, and shows "Linked".
  - It has no Unlink control.
- **`liffAsem`:**
  - `startLiffAsem()` uses `returnTarget: 'liff-link'` and `redirectUri = origin + '/liff/'`, with storage key `netzero:liff-asem`.
  - `completeLiffAsem({ code, state }) → pair`, which is transient.
  - The `#/auth/asem-complete` route in `LiffApp` renders `LiffAsemComplete`, which completes the sign-in, then connects as above.
  - If ASEM cannot complete inside LINE, it shows "Open in your browser to connect with ASEM" (the accepted fallback).
- **`#/liff/undo?change=`** shows the masked account and what moves back, then calls `undo`.
- **`ConnectBanner`** appears on every LIFF page while `status().undoOffer` is open.

- [ ] **Step 1: Write the failing tests.**
  - `connect sends confirm and a fresh ID token`;
  - `temporary website session is signed out after connect`;
  - `website IndexedDB is never written during connect`;
  - `banner shows the masked account and links to undo`;
  - `undo shows the result`;
  - `ASEM completion inside LIFF connects without touching the website session`.
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test --prefix netzero-client -- --watchAll=false`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add LIFF connect, ASEM connect and undo`.

### Task 23: Website settings LINE section

**Files:**
- Create: `netzero-client/src/pages/Profile/LineSection.js`, with a test
- Modify: `netzero-client/src/pages/Profile/Profile.js` (render it for the signed-in owner)

**Interfaces:** uses `createLineApi(axiosInstance)`: `status()` and `unlink({ password })`. It shows the link status and `linkedAt`, and an Unlink button that asks for the password. When the account has no link, it shows nothing.

- [ ] **Step 1: Write the failing tests:**
  - `unlink asks for the password and sends it`;
  - `wrong password shows the server message`;
  - `no section without a link`.
- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** with the message `Add LINE section to profile settings`.

### Task 24: `/liff/` delivery with a strict content security policy

**Files:**
- Modify: `netzero-client/nginx.conf`, `netzero-client/Dockerfile` (`ENV INLINE_RUNTIME_CHUNK=false` in the build stage), `scripts/jenkins-ci.sh` (`INLINE_RUNTIME_CHUNK=false` on the build line, then `node tests/architecture/checkNoInlineScripts.cjs netzero-client/build/index.html`)
- Create: `tests/architecture/liffDelivery.test.cjs`, `tests/architecture/checkNoInlineScripts.cjs`

**Interfaces:**
- **nginx:** `log_format liff_noquery` (outside `server`) logs `$request_method $uri`, without `$args`.
- **`location ^~ /liff/`:**
  - `try_files $uri /index.html;` and `access_log /var/log/nginx/access.log liff_noquery;`;
  - the three existing security headers, repeated because a location's `add_header` replaces the server-level ones;
  - `add_header Content-Security-Policy "<policy>" always;`.
- **The policy:**
  - `default-src 'none'`;
  - `script-src 'self' <LIFF SDK origin>`;
  - `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`;
  - `font-src https://fonts.gstatic.com`;
  - `img-src 'self' data: <API image origin> <LINE profile-image origin>`;
  - `connect-src 'self' <API origin> <LINE API origins>`;
  - `base-uri 'none'; object-src 'none'; form-action 'self'; frame-ancestors 'none'`.

  The angle-bracket origins come from Task 19. The API origin comes from the same build-time `REACT_APP_API_BASE_URL`, written into the conf by the Dockerfile with `envsubst`.

- [ ] **Step 1: Write the failing tests.**
  - `liffDelivery.test.cjs` reads `nginx.conf` and checks:
    - the `/liff/` block exists with the CSP;
    - `script-src` has no `'unsafe-inline'` or `'unsafe-eval'`;
    - `frame-ancestors 'none'` is set;
    - the repeated security headers are present;
    - the log format has no `$args` or `$request_uri`.
  - `checkNoInlineScripts.cjs` fails on any `<script>` without `src`.
- [ ] **Step 2: Run and confirm they fail.** Run `node --test tests/architecture/liffDelivery.test.cjs`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests, then a local Docker build of the client.** Open `/liff/` in the dev stack with the real LIFF app (memory: rebuild the NetZero client image from the branch). Expected:
  - tests PASS;
  - no CSP violations in the console for reserve, link, ASEM return and undo;
  - the access log shows no `liff.state` query.
- [ ] **Step 5: Commit** with the message `Serve LIFF pages under /liff/ with a strict CSP`.

## Part R4: Go-live and records

### Task 25: Integration and production go-live

Each item needs the user's separate authorization.

- [ ] **Step 1: Run the full CI** in a worktree of `line-assistant`: `scripts/jenkins-ci.sh` and the `tests/line` and `tests/auth` MySQL suites. Expected: all PASS. Then merge to `main` and remove the worktree (memory: candidate → worktree → main).
- [ ] **Step 2: Production LINE setup, with the user.**
  - Create the Messaging API channel and the LINE Login channel with the LIFF app, under one LINE provider.
  - The LIFF endpoint is `https://<site>/liff/`, with scopes `openid`, `profile` and `chat_message.write`.
  - Allow push messages.
  - Write the five secret files on the host and set the env values.
  - Register the `/liff/` ASEM callback (`NETZERO_LIFF_APP_URL`).
- [ ] **Step 3: Deploy the schema and the code.**
  - Back up the database.
  - Apply `sql/upgrades/2026-12-18-line-assistant.sql`.
  - Deploy the server and client with `LINE_ASSISTANT_ENABLED=false`.
  - Confirm the public proxy passes the `/liff/` CSP header.
- [ ] **Step 4: Turn on and check.**
  - Set `LINE_ASSISTANT_ENABLED=true`, set the webhook URL and run `scripts/setupLineRichMenu.js`.
  - Smoke test on a phone: ask in a group, reserve with the ticket, another person's ticket is refused, connect and undo, cancel.
  - Expected: the design's Phase 1 "done when" is met.

### Task 26: Records

- [ ] **Step 1: Write the outcome record.** Create `docs/server/architecture-logs/code-changes/2026-12-18-line-assistant-phase1.md` with:
  - what shipped;
  - the test results, distinguishing automated, MySQL, real-model eval and phone checks;
  - the spike results;
  - any deviations.

  Link it from the server and client `architecture-logs/CURRENT.md` files. Update the design's status line and both plan indexes.
- [ ] **Step 2: Ask the user** which durable rule, if any, to add to `docs/GENERAL_ARCHITECTURE.md`. Candidates: the client policy as the single source for client ids, and feature-only failure for optional providers. Record an approved rule in `docs/server/architecture-logs/rule-updates/`.
