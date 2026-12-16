# Communities NetZero client implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build rollout step 3 of the communities design in the NetZero React client: membership-based menus with a transitional fallback, community selectors on the product and event forms, dashboards that list what the caller manages, a community management page, and a Glocal listing editor.

**Architecture:** `AuthContext` loads the caller's memberships after every sign-in, guarded by the session generation, and exposes them beside `user`. Pure helpers in `src/utils/` decide what each menu, selector and editor shows; the server still decides every right. New HTTP calls live in `src/api/` service objects over the shared `axiosInstance`. Pages and panels follow the existing `Page.jsx` + `usePage.js` (+ `PageHandler.js`) layout with colocated SCSS modules.

**Tech Stack:** React 18, react-router-dom 6 (`HashRouter`), Create React App 5 (Jest 27 with Testing Library), axios 1, Sass modules.

**Spec:** [Communities design](../../server/implementation-plans/2026-12-16-communities-and-glocal-products-design.md), sections 6 (rights), 7 (API), 8 (NetZero client changes) and 13 (authentication controls). The server API it calls is built on branch `communities` ([development result](../../server/architecture-logs/code-changes/2026-12-16-communities-server-dev.md)).

## Global Constraints

- Work on branch `communities-client`, created from `communities` in the `netzero-project/` checkout. Commit after each task. Do not merge, push, deploy or change the development database.
- Architecture: general-architecture `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c`, its [React client guidelines](/Users/thitanatnasongkhla/.codex/skill-releases/general-architecture/277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c/references/CLIENT-REACT-GUIDELINES.md) for gaps, and the [NetZero architecture](../../GENERAL_ARCHITECTURE.md) API contract. Keep the client's own conventions: service objects in `src/api/` built on `axiosInstance`, `ApiResponse`/`ApiError` from `src/api/types.js`, page or component folders holding `X.jsx`, `X.module.scss`, `useX.js` and, where the folder already has one, `XHandler.js`. No new libraries.
- Client checks only show or hide UI (design section 13). Never treat a helper's answer as authorization, and always show the server's message when a call is refused.
- Field names: product and event bodies and responses stay snake_case (`community_id`, `community: { id, slug, name_th, name_en } | null`). The communities and Glocal listing APIs are camelCase. Do not rename existing fields.
- Paging: `limit` at most 100. A screen that needs a whole collection requests successive pages (NetZero architecture rule 10).
- Transitional fallback: until rollout step 6, every access helper also accepts `user.role === 'community_head'`. That value appears only in `LEGACY_COMMUNITY_HEAD_ROLE` in `src/utils/communityAccess.js` and in the role label in `src/utils/userFormatting.js`, so step 6 deletes it in one place. Deviation for review: the design says "remove the role label"; this plan keeps that label until step 6 so heads who still hold the old role do not see "ไม่ระบุ" on their profile before step 4.
- A failed membership load never fails sign-in, and a membership response that arrives after sign-out or an account switch is ignored (design sections 8 and 13).
- UI text is Thai, matching the existing dashboards.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Commands

Run from `netzero-project/netzero-client/`.

| Name | Command |
| --- | --- |
| unit | `CI=true npx react-scripts test --watchAll=false` (append test paths to narrow) |
| build | `BUILD_PATH="$(mktemp -d)" REACT_APP_API_BASE_URL=http://localhost:3021 npx react-scripts build 2>&1 \| tee /tmp/nz-build.log; grep -c "Line " /tmp/nz-build.log` |

Baseline on `communities` (b7491c5): unit 5 suites, 14 tests, all pass; build passes with 65 existing warning lines. After every task: unit passes, build passes, the warning-line count stays at or below 65, and no warning names a file this plan creates.

The development client on port 3020 and API on port 3021 run from this checkout with live reload. Development accounts are `dev-admin@example.com` (1001, admin), `dev-user@example.com` (1002) and `dev-community-head@example.com` (1003, role `seller` since the server's step 4 rehearsal, head of `hmong-nan-khun-sathan`, community id 4). Passwords are in `netzero-server/sql/seed/README.md`; never print them. Sign-in is limited to 5 per 15 minutes per IP.

## Review Focus

1. A membership response that arrives after sign-out or an account switch must not give the next account the previous account's menus. Task 2 test "ignores memberships that arrive after the account changed".
2. A head who opens the event dashboard URL while memberships are still loading must see a loading state, not "no access". Task 3 test "reports checking while memberships load".
3. Editing a product whose community is not among the editor's choices (an admin, or a creator who left the community) must keep that community selected and send it back unchanged. Task 4 test "keeps the current community when it is not a choice".
4. Switching communities on the management page while the previous member list is still loading must never show the previous community's members. Task 6 test "ignores members of a community that is no longer selected".
5. Switching Glocal display on without the member's consent, and removing the last head, must show the refusal instead of failing silently. Task 6 tests "requires consent to show a member on Glocal" and "shows the server message when a change is refused".

---

### Task 0: Branch and plan

**Files:**
- Modify: `docs/client/implementation-plans/CURRENT.md`, the status line of `docs/server/implementation-plans/2026-12-16-communities-and-glocal-products-design.md`

- [ ] **Step 1:** From `netzero-project/`, confirm `git status` is clean apart from this plan, then `git switch -c communities-client`.
- [ ] **Step 2:** In the client plan index, replace the "proposed in the server-owned communities design" line with a link to this plan ("in progress on `communities-client`"). In the design's status line, replace "the NetZero client and Glocal plans follow" with links to this plan and to Glocal's plan (`../../../../glocal-project/docs/client/implementation-plans/2026-12-16-glocal-netzero-catalog.md`).
- [ ] **Step 3:** Run unit and build. Expected: the baseline above.
- [ ] **Step 4:** `git add docs && git commit -m "Add the communities client implementation plan"`.

### Task 1: API services

**Files:**
- Create: `src/api/communities.js`, `src/api/communities.test.js`, `src/api/paging.js`, `src/api/paging.test.js`
- Modify: `src/api/products.js`, `src/api/reservations.js`, `src/api/events.js`, `src/api/index.js`

**Interfaces:**
- Produces:
  - `fetchAllPages(fetchPage, { pageSize = 100, maxPages = 50 } = {}) -> Promise<Array>` in `paging.js`. Calls `fetchPage({ limit, offset })`, which resolves to an array, until a page is shorter than `pageSize`. Throws `Error('The collection has more than ' + pageSize * maxPages + ' items')` when `maxPages` pages are all full.
  - `communitiesService` (named and default export of `communities.js`), each method resolving to the response's `data` and rejecting with `ApiError.fromAxiosError(error)`:
    - `getMyMemberships() -> Promise<Array<{ community: Community, role: 'head' | 'member' }>>` (`GET /api/v1/communities/my`)
    - `listActiveCommunities() -> Promise<Community[]>` (`GET /api/v1/communities`, all pages)
    - `listAllCommunities() -> Promise<Community[]>` (`GET /api/v1/communities/admin/list`, all pages)
    - `createCommunity(input) -> Promise<Community>`, `updateCommunity(communityId, updates) -> Promise<Community>` (`POST /`, `PATCH /:communityId`; camelCase `slug, nameTh, nameEn, type, region, province, status`)
    - `listMembers(communityId) -> Promise<ManagedMember[]>`, `addMember(communityId, { email, role }) -> Promise<ManagedMember>`, `updateMember(communityId, userId, updates) -> Promise<ManagedMember>`, `removeMember(communityId, userId) -> Promise<void>`
  - `Community` is `{ id, slug, name: { th, en }, type, region, province, status, members?, activeHeadCount? }`. `ManagedMember` is `{ userId, firstName, lastName, email?, displayName: { th, en }, title: { th, en }, expertise: [{ th, en }], photoUrl, role, showOnGlocal, displayOrder, joinedAt, glocalConsent }`; `email` is present for admins only.
  - `productsService.getAllMyProducts() -> Promise<ApiResponse>` (`data` holds every page of `GET /products/my`), `productsService.getGlocalListing(productId) -> Promise<GlocalListing | null>`, `productsService.saveGlocalListing(productId, listing) -> Promise<GlocalListing>` (`PUT /products/:id/glocal-listing`).
  - `GlocalListing` is `{ productId, isPublished, isPinned, titleEn, descriptionEn, category, unit, priceOnRequest, priceNote: { th, en }, materials: { th, en }, certifications: string[] }`. The PUT body is the same object without `productId`.
  - `reservationsService.getAllMyProductReservations() -> Promise<ApiResponse>` (every page of `GET /reservations/my-products`).
  - `eventsService.getManagedEvents() -> Promise<ApiResponse>` (every page of `GET /events/my`; not cached).

- [ ] **Step 1: Write the failing tests.** Mock `./client` (`axiosInstance.get/post/patch/put/delete` as `jest.fn()`).
  - `paging.test.js` "stops after a short page": pages of 100, 100 and 3 items give 203 items and three calls with offsets 0, 100, 200. "throws when every page is full": `maxPages: 2` with full pages rejects with the message above.
  - `communities.test.js` "returns memberships from /communities/my": `get` resolves `{ data: { data: [{ community: { id: 4 }, role: 'head' }] } }`; the result equals that array and `get` was called with `'/api/v1/communities/my'`.
  - "surfaces the server message and status": `post` rejects with `{ response: { status: 409, data: { message: 'Already a member' } } }`; `addMember(4, { email: 'a@b.c', role: 'member' })` rejects with an error whose `message` is `'Already a member'` and `statusCode` is `409`.
  - "returns null when a product has no Glocal listing": `get` resolves `{ data: { data: null } }`; `productsService.getGlocalListing(9004)` resolves `null`.
- [ ] **Step 2:** Run unit on the two new test files. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement the interfaces. Export `communitiesService` from `src/api/index.js` and add it to `api`.
- [ ] **Step 4:** Run unit and build. Expected: PASS; no new warnings.
- [ ] **Step 5:** Commit "Add community, Glocal listing and paged list calls to the client API".

### Task 2: Memberships in the auth state

**Files:**
- Modify: `src/contexts/AuthContext.js`, `src/contexts/AuthContext.test.js`

**Interfaces:**
- Consumes: `communitiesService.getMyMemberships` (Task 1). Import it from `'../api/communities'` so tests can mock that module.
- Produces on `useAuth()`: `memberships: Array<{ community, role }>` (`[]` when signed out), `membershipStatus: 'idle' | 'loading' | 'ready' | 'failed'` (`'idle'` when signed out), and `refreshMemberships() -> Promise<void>`.

Approach: an effect keyed on `state.user?.id` loads memberships whenever the signed-in account changes, so sign-in, restore and session changes from other tabs all trigger it. Before the request, capture `authService.readSession().generation` and the user id. Drop the result unless both still match when it settles, and drop it after the effect's cleanup. A failure sets `membershipStatus: 'failed'` and `memberships: []` and leaves `user` untouched. Signing out clears both fields. `refreshMemberships` uses the same guard.

- [ ] **Step 1: Write the failing tests** in `AuthContext.test.js`. Add `readSession: jest.fn()` to the `authService` mock and mock `../api/communities`. Render a probe that prints `user?.id`, `membershipStatus` and the community ids.
  - "loads memberships after a restored sign-in": restore resolves user 7, `readSession` returns `{ generation: 'g1', user: { id: 7 } }`, memberships resolve `[{ community: { id: 4 }, role: 'head' }]`. Expect status `ready` and community `4`.
  - "keeps the user signed in when memberships fail": memberships reject. Expect user `7`, status `failed`, no communities.
  - "ignores memberships that arrive after the account changed": memberships return a deferred promise. Then the `subscribe` listener receives `{ user: null }` and `readSession` returns `{ generation: 'g2', user: null }`. Resolve the deferred with community 4. Expect status `idle` and no communities.
  - Keep the existing restore test passing.
- [ ] **Step 2:** Run unit on `src/contexts/AuthContext.test.js`. Expected: the three new tests FAIL.
- [ ] **Step 3:** Implement as described, adding reducer actions for the two fields.
- [ ] **Step 4:** Run unit and build. Expected: PASS; no new warnings.
- [ ] **Step 5:** Commit "Load community memberships into the auth state".

### Task 3: Membership-based menus and access gates

**Files:**
- Create: `src/utils/communityAccess.js`, `src/utils/communityAccess.test.js`, `src/components/common/FloatingNavBar/FloatingNavBar.test.js`
- Modify: `src/components/common/FloatingNavBar/FloatingNavBar.jsx`, `FloatingNavBarHandler.js`, `src/pages/SellerDashboard/SellerDashboard.jsx`, `useSellerDashboard.js`, `src/pages/EventDashboard/EventDashboard.jsx`, `EventDashboardHandler.js`, `src/components/dashboard/ProductSurveyForm/ProductSurveyForm.jsx`, `src/components/dashboard/ProductModal/ProductModal.jsx`, `src/utils/userFormatting.js`

**Interfaces:**
- Consumes: `memberships`, `membershipStatus` from `useAuth()` (Task 2).
- Produces, in `communityAccess.js` (pure; `user` may be null, `memberships` is Task 2's array):
  - `LEGACY_COMMUNITY_HEAD_ROLE = 'community_head'`, marked "remove at rollout step 6"
  - `isAdmin(user)`, `headedCommunityIds(memberships) -> number[]`, `isHeadOf(memberships, communityId) -> boolean`
  - `canUseSellerDashboard(user, memberships)`: role `seller`, admin, the legacy role, or any membership
  - `canUseEventDashboard(user, memberships)`: admin, the legacy role, or any head membership
  - `canManageCommunities(user, memberships)`: admin or any head membership (no legacy fallback: before step 4 there are no memberships to manage)
  - `canSkipProductSurvey(user, memberships, communityId)`: admin, the legacy role, or head of `communityId` (P15)
  - `canEditGlocalListing(user, memberships, product)`: admin, or head of `product.community_id` when it is set (P5)
  - `resolveAccess({ allowed, user, membershipStatus }) -> 'allowed' | 'checking' | 'denied'`: `allowed` wins; a signed-in user whose status is `idle` or `loading` is `checking`; anything else is `denied`.

- [ ] **Step 1: Write the failing tests.**
  - `communityAccess.test.js` covers each helper for: admin; role `seller` with no memberships; role `user` with a member row of 4; role `seller` heading 4; the legacy role with no memberships; `null`. Required cases include: "a head with role seller can use the event dashboard"; "a plain member can use the seller dashboard but not the event dashboard"; "the legacy role keeps both dashboards and the survey skip"; "only heads of the product's community or admins skip the survey"; "an admin edits listings of products without a community, a head does not"; "reports checking while memberships load" (`resolveAccess({ allowed: false, user: { id: 3 }, membershipStatus: 'loading' })` is `'checking'`; with `'failed'` it is `'denied'`).
  - `FloatingNavBar.test.js` (mock `useAuth`, render inside `MemoryRouter`, open the user menu): a role `seller` head of 4 sees "Seller Dashboard", "Event Dashboard" and "จัดการชุมชน"; role `user` with a member row sees "Seller Dashboard" only; role `user` with no memberships sees neither dashboard.
- [ ] **Step 2:** Run unit on both files. Expected: FAIL.
- [ ] **Step 3:** Implement `communityAccess.js`. Replace every `community_head` role check:
  - FloatingNavBar desktop and mobile menus use `canUseSellerDashboard` and `canUseEventDashboard`, and both gain a "จัดการชุมชน" entry for `canManageCommunities` that navigates to `/community-management` (a new `handleCommunityManagementClick`; Task 6 adds the route).
  - SellerDashboard and EventDashboard gate with `resolveAccess`. `checking` renders the page's existing loading spinner; `denied` keeps today's unauthorized block with its message updated to the new rule. Their data effects run only when allowed and also depend on `memberships`.
  - ProductSurveyForm takes a new optional prop `communityId` (default `null`) and shows the skip button when `canSkipProductSurvey(user, memberships, communityId) && onCancel`. ProductModal passes `communityId={product?.community_id ?? null}`.
  - `userFormatting.js`: leave the `community_head` label, with a comment pointing at `LEGACY_COMMUNITY_HEAD_ROLE` (see Global Constraints).
  Afterwards `grep -rn "community_head" src` matches only `communityAccess.js`, `userFormatting.js` and tests.
- [ ] **Step 4:** Run unit and build. Expected: PASS; no new warnings.
- [ ] **Step 5:** Commit "Show community menus from memberships, keeping the old role during the transfer".

### Task 4: Community selectors on the product and event forms

**Files:**
- Create: `src/components/dashboard/CommunitySelect/CommunitySelect.jsx`, `CommunitySelect.module.scss`, `useCommunityChoices.js`, `CommunitySelect.test.js`, `src/components/dashboard/ProductModal/ProductModalHandler.test.js`
- Modify: `src/utils/communityAccess.js`, `src/utils/communityAccess.test.js`, `src/components/dashboard/ProductModal/useProductModal.js`, `ProductModalHandler.js`, `ProductModal.jsx`, `src/components/dashboard/EventModal/useEventModal.js`, `EventModalHandler.js`, `EventModal.jsx`, `src/components/dashboard/index.js`

**Interfaces:**
- Consumes: `communitiesService.listActiveCommunities` (Task 1), `useAuth()` memberships (Task 2), `isAdmin` (Task 3).
- Produces:
  - In `communityAccess.js`: `toCommunityOption(community) -> { id, nameTh, nameEn }`, accepting both the `{ name: { th, en } }` and `{ name_th, name_en }` shapes. `communityChoices({ purpose, user, memberships, activeCommunities, current }) -> Array<{ id, nameTh, nameEn }>`. Purpose `'product'` gives every active community for admins, otherwise the active communities the user belongs to. Purpose `'event'` gives every active community for admins, otherwise the active communities the user heads. `current` (the record's `community` ref or `null`) is always included. Results are unique by id and sorted by `nameTh`.
  - `useCommunityChoices({ purpose, current }) -> { options, status: 'loading' | 'ready' | 'failed' }`: loads `listActiveCommunities()` only for admins, ignoring a result after unmount.
  - `<CommunitySelect id purpose value onChange current allowNone disabled />`. `value` is `''` (no community) or an id string. `onChange(value)` receives the same form. The none option ("ไม่ระบุชุมชน") shows when `allowNone`.
  - Product form state gains `community_id` (`''` or an id string, from `product?.community_id`). The submitted body always carries `community_id` (`null` or a number). Event form state gains `community_id`; the submitted body carries it as a number when chosen (the handler's existing empty-field removal drops `''`).

- [ ] **Step 1: Write the failing tests.**
  - `communityAccess.test.js`: "an admin chooses among every active community"; "a member chooses among their own active communities for products"; "a plain member has no event choices"; "keeps the current community when it is not a choice" (`current: { id: 9, name_th: 'ก', name_en: 'A' }` for a user with no memberships gives exactly `[{ id: 9, nameTh: 'ก', nameEn: 'A' }]`); "archived memberships are not choices".
  - `CommunitySelect.test.js` (mock `useAuth` and `communitiesService`): a head of 4 sees community 4 and "ไม่ระบุชุมชน"; choosing it calls `onChange('4')`; an admin's options come from `listActiveCommunities`.
  - `ProductModalHandler.test.js` (call the handler with stub hook functions and a stub `onSave`): submitting with `community_id: ''` sends `community_id: null`; with `'4'` it sends `4`.
- [ ] **Step 2:** Run unit on the three files. Expected: FAIL.
- [ ] **Step 3:** Implement. ProductModal renders `CommunitySelect` (purpose `product`, `allowNone`) after the category field. In edit mode, when the chosen value differs from `product.community_id`, show under it, with `role="status"`: "การเปลี่ยนชุมชนจะยกเลิกการเผยแพร่สินค้านี้บน Glocal จนกว่าหัวหน้าชุมชนหรือผู้ดูแลระบบจะเผยแพร่อีกครั้ง" (P13). EventModal renders `CommunitySelect` (purpose `event`, `allowNone` only when the event has no community yet). The server decides whether a community is required (P9); its 400 message already reaches the modal's error area.
- [ ] **Step 4:** Run unit and build. Expected: PASS; no new warnings.
- [ ] **Step 5:** Commit "Choose a community on the product and event forms".

### Task 5: Dashboards list what the caller manages

**Files:**
- Create: `src/utils/communityGrouping.js`, `src/utils/communityGrouping.test.js`
- Modify: `src/pages/SellerDashboard/useSellerDashboard.js`, `SellerDashboardHandler.js`, `SellerDashboard.jsx`, `src/components/dashboard/ProductManagementPanel/ProductManagementPanel.jsx`, `ProductManagementPanel.module.scss`, `src/components/dashboard/ReservationManagementPanel/ReservationManagementPanel.jsx`, `ReservationManagementPanel.module.scss`, `src/pages/EventDashboard/EventDashboardHandler.js`

**Interfaces:**
- Consumes: `getAllMyProducts`, `getAllMyProductReservations`, `getManagedEvents` (Task 1), `toCommunityOption` (Task 4).
- Produces: `groupByCommunity(items, communityOf) -> Array<{ key: string, community: { id, nameTh, nameEn } | null, items }>`. `communityOf(item)` returns a community ref or `null`. The group without a community comes first (key `'none'`), then one group per community (key `'community-' + id`) sorted by `nameTh`. Item order inside a group is preserved.

- [ ] **Step 1: Write the failing tests** in `communityGrouping.test.js`: "puts items without a community first"; "sorts community groups by Thai name"; "keeps item order inside a group"; "returns no groups for no items".
- [ ] **Step 2:** Run unit on that file. Expected: FAIL.
- [ ] **Step 3:** Implement and wire:
  - Every seller-dashboard load and refresh uses `getAllMyProducts` and `getAllMyProductReservations`.
  - ProductManagementPanel groups `products` by `product.community` under a heading per group, with no heading when the only group is `'none'`.
  - ReservationManagementPanel takes a new optional prop `products` (default `[]`) and groups reservations by the community of the product with `product_id`. SellerDashboard passes its products. A reservation whose product is not in the list goes to `'none'`.
  - Both EventDashboardHandler loads (events and stats) use `getManagedEvents` instead of `userEventsService.getMyEvents` (P19).
- [ ] **Step 4:** Run unit and build. Expected: PASS; no new warnings.
- [ ] **Step 5:** Commit "List managed products, reservations and events, grouped by community".

### Task 6: Community member management page

**Files:**
- Create: `src/utils/communityForms.js`, `src/utils/communityForms.test.js`, `src/components/community/CommunityMembersPanel/CommunityMembersPanel.jsx`, `CommunityMembersPanel.module.scss`, `useCommunityMembers.js`, `useCommunityMembers.test.js`, `src/pages/CommunityManagement/CommunityManagement.jsx`, `CommunityManagement.module.scss`
- Modify: `src/App.js`

**Interfaces:**
- Consumes: `communitiesService` member methods and `listAllCommunities` (Task 1), `memberships`, `refreshMemberships` (Task 2), `canManageCommunities`, `isAdmin`, `resolveAccess` (Task 3).
- Produces:
  - In `communityForms.js`: `PHOTO_PATH_PATTERN` (`/^images\/[a-z0-9][a-z0-9/_.-]*\.(jpe?g|png|webp)$/`, and no `..`), `toMemberForm(member)`, and `buildMemberUpdate(form, member) -> object`. It returns only changed fields, in the API's shape: `role`, `displayName { th, en }`, `title { th, en }`, `expertise`, `photoUrl` (`''` becomes `null`), `showOnGlocal`, `displayOrder`. It adds `memberAgreed: true` when `showOnGlocal` turns on with `form.memberAgreed` checked. It throws an `Error` with a Thai message when consent is missing, when there are more than 10 expertise rows or a row is missing either language, or when the photo path does not match.
  - `useCommunityMembers(communityId) -> { members, status: 'idle' | 'loading' | 'ready' | 'failed', error, pending, reload, addMember({ email, role }), updateMember(userId, updates), removeMember(userId) }`. It reloads when `communityId` changes and ignores results for a community that is no longer selected. Mutations set `pending`, refuse to start while one is pending, set `error` to the server's message on failure, and reload the list on success. When the change affects the signed-in user, they also call `refreshMemberships`.
  - Route `/community-management` renders `CommunityManagement`. It gates with `resolveAccess` and `canManageCommunities`. Its community picker lists the communities the user heads, or every community from `listAllCommunities` for admins, and it renders `CommunityMembersPanel` for the chosen community. The panel lists members (name, Thai and English display names, role, Glocal display, order, and email when present). It adds a member by email and role, changes a role, edits the public profile and Glocal display (with the consent checkbox "สมาชิกยินยอมให้แสดงข้อมูลบน Glocal แล้ว"), and removes a member after `window.confirm`.

- [ ] **Step 1: Write the failing tests.**
  - `communityForms.test.js`: "requires consent to show a member on Glocal" (turning `showOnGlocal` on without `memberAgreed` throws; with it, the update includes `showOnGlocal: true, memberAgreed: true`); "sends only changed fields"; "turns an empty photo path into null"; "rejects a photo path outside images/" (`'https://x/y.jpg'` and `'images/../a.jpg'` throw); "rejects more than 10 expertise rows".
  - `useCommunityMembers.test.js` (`renderHook` from `@testing-library/react`, mocked `communitiesService`): "ignores members of a community that is no longer selected" (community 4's list resolves after switching to 5, and the hook shows only 5's members); "shows the server message when a change is refused" (`removeMember` rejects with `ApiError('A community must keep at least one head', ..., 409)`, `error` equals that message, and the list is unchanged); "does not start a second change while one is pending".
- [ ] **Step 2:** Run unit on both files. Expected: FAIL.
- [ ] **Step 3:** Implement and add the route.
- [ ] **Step 4:** Run unit and build. Expected: PASS; no new warnings.
- [ ] **Step 5:** Commit "Add the community member management page".

### Task 7: Community administration for admins

**Files:**
- Create: `src/components/community/CommunityAdminPanel/CommunityAdminPanel.jsx`, `CommunityAdminPanel.module.scss`, `useCommunityAdmin.js`, `useCommunityAdmin.test.js`
- Modify: `src/utils/communityForms.js`, `src/utils/communityForms.test.js`, `src/pages/CommunityManagement/CommunityManagement.jsx`

**Interfaces:**
- Consumes: `listAllCommunities`, `createCommunity`, `updateCommunity` (Task 1), the page from Task 6.
- Produces:
  - In `communityForms.js`: `COMMUNITY_SLUG_PATTERN` (`/^[a-z0-9]+(-[a-z0-9]+)*$/`), `isCommunitySlug(value)` (at most 80 characters, not all digits, not `my`), `toCommunityForm(community)`, and `buildCommunityInput(form, { isCreate }) -> object` with trimmed `nameTh`, `nameEn`, `type`, `region` (`''` becomes `null`) and `province` (`''` becomes `null`), plus `slug` only when creating. It throws a Thai message for a bad slug or an empty name.
  - `useCommunityAdmin(enabled) -> { communities, status, error, pending, reload, create(form), update(communityId, form), setArchived(communityId, archived) }`. It lists through `listAllCommunities` and reloads after each successful change. Mutations follow Task 6's pending and error rules.
  - For admins only, `CommunityManagement` shows a second tab, "ชุมชนทั้งหมด", rendering `CommunityAdminPanel`: every community with its status and `activeHeadCount`, communities without an active head marked, a create form, an edit form, and archive or restore after `window.confirm` (P11, O5).

- [ ] **Step 1: Write the failing tests.** `communityForms.test.js`: "rejects slugs that are all digits, 'my' or not hyphenated lowercase"; "sends the slug only when creating"; "turns empty region and province into null". `useCommunityAdmin.test.js`: "archives through updateCommunity with status archived and reloads"; "does not load when not enabled".
- [ ] **Step 2:** Run unit on both files. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run unit and build. Expected: PASS; no new warnings.
- [ ] **Step 5:** Commit "Add community administration for admins".

### Task 8: Glocal listing editor in the product dialog

**Files:**
- Create: `src/components/dashboard/GlocalListingEditor/GlocalListingEditor.jsx`, `GlocalListingEditor.module.scss`, `useGlocalListingEditor.js`, `glocalListingForm.js`, `glocalListingForm.test.js`, `useGlocalListingEditor.test.js`
- Modify: `src/components/dashboard/ProductModal/ProductModal.jsx`, `src/components/dashboard/index.js`

**Interfaces:**
- Consumes: `getGlocalListing`, `saveGlocalListing` (Task 1), `canEditGlocalListing` (Task 3).
- Produces:
  - In `glocalListingForm.js`: `GLOCAL_CATEGORIES`, the ordered list `vegetable, fruit, herb, textile, food-beverage, event` with Thai labels; `toListingForm(listing | null)`, whose defaults for `null` are unpublished, unpinned, empty text, no category and no certifications; and `toListingPayload(form) -> object`, the PUT body. Certifications are edited one per line, and the payload trims them, drops empty lines and allows at most 20 of up to 100 characters each. It throws a Thai message when no category is chosen.
  - `useGlocalListingEditor(productId) -> { form, setField, status, error, saving, saved, save() }`. It loads when `productId` changes, ignores a load for a previous product, and refuses a second save while one is pending.
  - ProductModal renders `<GlocalListingEditor productId />` below the product form (outside its `<form>`), in edit mode only and only when `canEditGlocalListing(user, memberships, product)`. It works on the saved product. Its own save button calls `saveGlocalListing` and shows the server's message on failure.

- [ ] **Step 1: Write the failing tests.** `glocalListingForm.test.js`: "fills defaults when there is no listing"; "round-trips a saved listing" (`toListingPayload(toListingForm(listing))` equals the listing without `productId`); "splits certifications by line and drops blanks"; "requires a category". `useGlocalListingEditor.test.js`: "ignores a listing loaded for a previous product"; "does not save twice at once".
- [ ] **Step 2:** Run unit on both files. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run unit and build. Expected: PASS; no new warnings.
- [ ] **Step 5:** Commit "Edit and publish a product's Glocal listing from the product dialog".

### Task 9: Development check, records and review

**Files:**
- Create: `docs/client/architecture-logs/code-changes/2026-12-16-communities-client-dev.md`
- Modify: `docs/client/architecture-logs/CURRENT.md`, `docs/client/implementation-plans/CURRENT.md`, `docs/server/architecture-logs/CURRENT.md`, the design's status line

- [ ] **Step 1:** Run unit and build. Expected: all pass, warning lines at or below 65.
- [ ] **Step 2: Development check.** `curl -s -o /dev/null -w '%{http_code}' http://localhost:3020/` returns 200 after the live reload. If a browser tool is available, sign in as `dev-community-head@example.com` and walk this path, then as `dev-admin@example.com`. Without a browser tool, record the path as not verified and give it to the user:
  1. The user menu shows Seller Dashboard, Event Dashboard and จัดการชุมชน.
  2. The seller dashboard shows products 9004 and 9010 under ชุมชนม้งบ้านขุนสถาน.
  3. Editing 9004 shows the community and the Glocal listing editor. Saving the listing unchanged succeeds.
  4. Changing 9004's community shows the unpublish warning. Cancel without saving.
  5. The event dashboard loads `/events/my`.
  6. Community management lists the members of community 4 without emails. Admins see emails and the "ชุมชนทั้งหมด" tab.
- [ ] **Step 3: Whole-branch review.** A fresh reviewer on the most capable model reviews `communities..communities-client`. Brief them with the design sections 6, 8 and 13, this plan, the pinned React client guidelines and the Review Focus. Fix confirmed findings with a test each.
- [ ] **Step 4: Record.** Write the result record: what changed, checks with before and after counts, what was not verified (browser walk-through if not done, staging, production), review findings and decisions. Link it from the client architecture index and the server index's communities line. Mark this plan "built and tested in development" in the client plan index and the design's status line. Commit "Record the communities client development result".
