# Communities NetZero client: development result

**Date** 2026-12-16 Asia/Bangkok
**Status** Built and tested in development on branch `communities-client`, cut from `communities` (not merged, not pushed). Staging and production are untouched.
**Plan and design** [Client implementation plan](../../implementation-plans/2026-12-16-communities-client-implementation.md) · [Communities design](../../../server/implementation-plans/2026-12-16-communities-and-glocal-products-design.md) sections 6, 7, 8 and 13 · [Server development result](../../../server/architecture-logs/code-changes/2026-12-16-communities-server-dev.md)

## What changed

| Area | Change |
| --- | --- |
| Memberships | `AuthContext` loads `GET /communities/my` after every sign-in, restore or account change and exposes `memberships`, `membershipStatus` and `refreshMemberships`. Results that arrive after sign-out or an account switch are dropped. A failed load never fails sign-in. A different account never inherits the previous account's memberships, and a refresh keeps the current list until its result arrives. |
| Menus and gates | `utils/communityAccess.js` decides what the menus show. The seller dashboard is for sellers, admins and community members; the event dashboard for admins and community heads; community management for admins and heads; the survey skip for admins and heads of the product's community (P15). Pages show a "checking" state while the session or memberships load. `community_head` is still accepted, only through `LEGACY_COMMUNITY_HEAD_ROLE`, until rollout step 6. |
| Forms | A shared `CommunitySelect` on the product form (the user's communities, or all active ones for admins) and the event form (communities the user heads). The record's current community is always offered. Changing a product's community shows the P13 unpublish warning. Product bodies always send `community_id`. Whether an event needs a community stays the server's decision (P9). |
| Dashboards | The seller dashboard reads every page of `/products/my` and `/reservations/my-products` and groups both by community. The event dashboard lists `GET /events/my` (P19). |
| Community management | New page `#/community-management`. Heads and admins add members by email, change roles, edit public profiles and switch Glocal display on with recorded consent (P8), and remove members. Admins also get an "all communities" tab to create, edit, archive and restore communities, with active head counts (O5). Server refusals (last head, rate limit, unknown email) are shown as they come. |
| Glocal listing | `GlocalListingEditor` in the product dialog, shown to heads of the product's community and admins (P5). It loads `GET /products/:id/glocal-listing`, a missing listing meaning defaults, and saves with `PUT`. |
| API layer | `api/communities.js`, `api/paging.js` (successive pages of 100, an error past 5000 items), and new product, reservation and event methods. Errors carry the server's message and status. |

## Verification

| Check | Before (`communities` b7491c5) | After |
| --- | --- | --- |
| Unit (`CI=true npx react-scripts test --watchAll=false`) | 5 suites, 14 tests | 17 suites, 80 tests |
| Build (`react-scripts build`) | passes, 65 warning lines | passes, 65 warning lines, none in new files |
| Development client on port 3020 | — | serves 200; container log "webpack compiled with 1 warning" on this branch |
| Client endpoints against the development API, signed in as `dev-community-head@example.com` (role `seller`, head of community 4) | — | memberships: head of `hmong-nan-khun-sathan`; `/events/my` 200; `/products/my` returns 9004 and 9010 in that community; `/reservations/my-products` 200; community 4's members listed without emails; listing 9004 read and saved back unchanged (200, identical); listing 9005 refused with 403 |

## Review

A fresh whole-branch review on Opus returned "ready with fixes": no critical findings, three important ones, and agreement with every executor ruling. One minor finding was raised to important because it broke Review Focus 2. Each of the four fixes has a test that failed first:

- An account switch rendered the previous account's memberships once. The `SET_USER` action now clears them when the account changes.
- A refresh emptied memberships while reloading, so a head editing their own row bounced to "checking" or "no access". A refresh now keeps the current list.
- A member change finishing after switching communities left the new community stuck loading. Loads and changes now check the selected community first.
- "No access" flashed while the session restored. The gates now treat the auth loading state as "checking".

Deferred minor findings:

- The same account signing in again in another tab while its membership load is pending keeps the menus hidden until the next load.
- The admin list keeps an old error after a successful refresh.
- A direct dashboard URL can run the paged loads up to three times.
- The community selector shows "no communities" instead of an error when the membership load failed.
- `ProductManagementPanel` references an undefined `styles.Groups` class, with no visible effect.
- Editing one language of a member's display name also saves the other language's shown fallback as an explicit value.

## Decisions made during the build

- The `community_head` role label stays until step 6 with the role fallback, so heads still holding the role do not see "ไม่ระบุ" before step 4 (deviation from design section 8, recorded in the plan).
- The dashboard "checking" state reuses each page's existing centred message layout. These pages have no spinner of their own.
- `MemberEditor.jsx` and `pages/CommunityManagement/useCommunityManagement.js` were added beside the planned files. The page owns one admin community list that feeds both the members picker and the admin tab.

## Not verified

- **Visual walk-through:** no browser tool was available in this session. Walk this path yourself on `http://localhost:3020`:
  1. Sign in as the development head and open the user menu. It should list Seller Dashboard, Event Dashboard and จัดการชุมชน.
  2. Open the seller dashboard and check that products 9004 and 9010 appear under the community heading.
  3. Edit 9004. Check that the community is selected, then change it and see the unpublish warning. Cancel without saving.
  4. In the same dialog, check that the Glocal listing editor loads and that saving it unchanged works.
  5. Open the event dashboard.
  6. Open community management. Then sign in as the development admin and check the extra "all communities" tab.
- **Staging and production:** nothing ran there.
- **Rollout:** the server branch `communities` and this branch must reach `main` in rollout order (design section 10). The client can merge after the server.
