# One dashboard for every role: design

**Date** 2026-12-17 Asia/Bangkok
**Status** Moved to Glocal on 2026-12-17 at the user's direction. The dashboard is built in the Glocal client: see the [Glocal dashboard design](../../../../glocal-project/docs/client/implementation-plans/2026-12-17-glocal-dashboard-design.md), now the canonical record. This document's rights (R1–R3, sections 3 and 3.1) and DC1–DC10 still apply there. Its NetZero-client plan is stopped, and branch `role-dashboard` stays unmerged as reference. Earlier status: rules and approach agreed with the user on 2026-12-17 (R1–R5). Frontend rules FR1–FR7 were added at the user's request the same day. DC1–DC10 are this design's calls. Updated the same day after the community profiles release ([`4b15dae`](../../server/architecture-logs/code-changes/2026-12-17-community-profiles.md)): DC5 shipped with it, and DC8 and section 3 follow the released member rules. [Implementation plan](2026-12-17-role-dashboard-implementation.md).
**Owner** NetZero client, and client only: the two `/communities/my` fields it needed (DC5) are released. This document is the canonical record; the server plan index links here.
**Rules** general-architecture `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c` and Superpowers 7.0.1 ([NetZero instructions](../../../AGENTS.md)), the [NetZero architecture](../../GENERAL_ARCHITECTURE.md) and the release's React client guidelines. Every right comes from the [communities design](../../server/implementation-plans/2026-12-16-communities-and-glocal-products-design.md) section 6 and the [community profiles design](../../server/implementation-plans/2026-12-17-community-profiles-and-glocal-netzero-only-design.md) sections 7.2–7.3. This design adds no right.

## 1. Why

NetZero has three management pages (Seller Dashboard, Event Dashboard, Community Management) and My Orders, each with its own access check and menu entry. Rights now come from community membership as well as the account's role, so one person can be a seller, the head of one community and a member of another. They should find all their work in one place and see only what they may do.

Several things the server already allows have no screen: an event's participants, reservations made at an event, approving products waiting to join an event, cancelling an event, and a member hiding themselves from Glocal or leaving a community.

## 2. Decisions agreed with the user

| ID | Decision |
| --- | --- |
| R1 | Follow the current rules: today's code plus the communities and community profiles designs. No new rights. |
| R2 | Sellers (`users.role = 'seller'`), members of any community and admins sell. A product stands alone or belongs to a community its creator belongs to (P4). Everyone else buys. |
| R3 | "Member" means a member of a community (`community_members.role = 'member'`). |
| R4 | One dashboard page that reuses today's panels. No new API (DC5's fields shipped with the community profiles release). |
| R5 | Out of scope: giving someone the seller label (no API exists; it is set in the database) and server enforcement of who may create a standalone product (owned by the [Products API plan](../../server/implementation-plans/2026-11-17-products-api-reliability-and-security.md)). |

## 3. Sections and who sees them

The client shows a section only to people the server would let use it (communities design section 8). Inside a section, the server decides each action; a refusal shows the server's message.

| Section (id) | Shown to | What it does | Rules |
| --- | --- | --- | --- |
| Overview (`overview`) | Every signed-in account | Counts that link to their section (DC4) | — |
| My orders (`orders`) | Every signed-in account | Today's My Orders: own reservations, view and cancel | — |
| Joined events (`joined-events`) | Every signed-in account | Events joined; leave upcoming active ones (DC10) | — |
| My communities (`my-communities`) | Accounts with at least one membership | Each community, role and Glocal display; hide self from Glocal; leave | P8, design 7.3, last-head rule; both actions also work on archived communities |
| Products and sales (`selling`) | Seller, admin, member of any community | Today's Seller Dashboard: products and their reservations | P4, P5, P12, P13, P15, P18, O1, O2 |
| Events (`events`) | Admin, head of any community; the legacy `community_head` role until rollout step 6 | Today's Event Dashboard plus event detail (DC7) | D7, P2, P3, P9, P19, O1 |
| Community (`community`) | Admin, head of any community | Today's Community Management: picker, members, community page tabs, admin's all-communities tab | D9, O3, O5, P8, P11, U4–U6, C15, C17 |

### 3.1 What each person can do

- **Every signed-in account:** orders, joined events, overview.
- **Seller:** create products with no community; for their own products edit, delete, change stock, upload images, add to events (pending until the event side approves unless they also manage the event, P2); their reservations with buyer details, confirm, cancel, change status. No Glocal publishing for products without a community (admin only, P5).
- **Member of X:** everything a seller has, plus putting their own products into X (P4). Sees only their own products (P12). My communities, also while X is archived: hide self from Glocal, and leave X, which deletes their row with its profile and photo. Hiding is one way for a member: showing them again needs a head or admin and recorded agreement (P8). A member cannot edit their own profile; a head or admin does.
- **Head of X:** everything above, plus for X: all of X's products and reservations with buyer details (P12, P18, O1); Glocal listing edit and publish (P5); survey skip (P15); X's events: create, edit, cancel, delete, participants, reservations at the event (buyer contact only for products they manage, O1), approve or reject waiting products (P2); members: list without email or phone, add by email (O3) or as a profile (U4), role, leader, profile and CU fields, photo, Glocal display with recorded agreement (P8), link an account (U5), remove (never the last head); community page text, images, timeline, videos and links (U6), refused while X is archived. Cannot reserve X's products (O2).
- **Admin:** everything, for every community and product, plus create, edit and archive communities and see those without an active head (O5); publish, feature and order community pages (U6, C15); Glocal listings for products without a community (P5); remove or demote the last head; unlink any account keeping its profile (C17); see members' account email; edit archived communities.

## 4. Design calls

| ID | Call | Why |
| --- | --- | --- |
| DC1 | Sections are URL-controlled: `/dashboard` opens the overview, `/dashboard/:section` a section. `/my-orders`, `/seller-dashboard`, `/event-dashboard` and `/community-management` redirect to `orders`, `selling`, `events` and `community`. An unknown section opens the overview. | Bookmarks and in-app links keep working; a section can be linked. |
| DC2 | The community picker stays inside the Community section. Products and sales and Events keep their grouping by community. No dashboard-wide community filter. | Matches today's panels; a filter would hide work without adding a right. |
| DC3 | The account menu has one "Dashboard" entry for every signed-in account and keeps "My Orders" pointing to `/dashboard/orders`. The Seller Dashboard, Event Dashboard and จัดการชุมชน entries go. | One entry point; buyers keep their shortcut. |
| DC4 | Overview counts come only from existing reads. Each card loads, fails and retries on its own. Reads made once per item are limited to the person's upcoming active events (products waiting for approval) and the communities they head (members shown on Glocal). Admins get "communities without an active head" from the admin list. | Counts must be authoritative; per-item reads stay bounded. |
| DC5 | `GET /api/v1/communities/my` returns `memberId` and `showOnGlocal` for each membership. Shipped with the community profiles release (`4b15dae`), with a route test and a MySQL check; no server change remains. The My communities actions appear only when `memberId` is present. | Member routes are keyed by member id (profiles design 7.3), and a plain member cannot list members, so this is how they address their own row. |
| DC6 | Account-specific reads used by the dashboard skip the shared client cache: joined events (`userEventsService.getMyEvents`, cached under a key that ignores the account and never cleared on sign-out) and event participants (`userEventsService.getEventUsers`). | The next account in the same tab must never see the previous account's list. |
| DC7 | Event detail has three tabs: participants, reservations at the event, and products. Approving is `PUT /api/v1/event-products/:id` with `{ status: 'confirmed' }` (`PATCH` refuses `status`). Rejecting a waiting product or removing a confirmed one is `DELETE`; the server blocks it while reservations are pending and its message is shown. Cancelling uses the existing cancel route. Buyer contact shows only where the server returned it (O1). | Uses only existing routes and keeps the server's rules visible. |
| DC8 | Leave deletes the member's row, with its profile and photo, and its confirmation says so. Hide's confirmation says a head must record agreement to show them again. My communities offers no self-unlink. | The server lets a linked member leave either way. A self-unlink (C17) would keep the community's copy of their profile, hidden and without an account. Two ways to leave would confuse members, and a person who leaves expects their details to go. An admin can still unlink an account and keep its profile. |
| DC9 | Labels are Thai, like the existing pages; the plan fixes the strings. | Consistency. |
| DC10 | "Leave" on a joined event shows only for active events in the future. | Leaving a past or cancelled event changes nothing useful. |

Access on the page: a signed-out visitor sees a sign-in prompt; while the session or memberships load, a checking message; a section the account cannot use shows a no-access notice with a link to the overview.

### 4.1 Frontend rules (user requirement, 2026-12-17)

The user asked that the dashboard respect frontend layer separation, the theme, SCSS reuse, no hard-coded CSS, shared components and the design language. Glocal's [client guide](../../../../glocal-project/docs/client/glocal/client-react-architecture.md) sections 2, 4 and 5 are the model; NetZero's own foundations and design language apply. A review of NetZero's client on 2026-12-17 found what these rules correct (section 4.2).

| ID | Rule |
| --- | --- |
| FR1 | **Layers.** `src/api/*` services own requests and response mapping (no JSX, no labels). `use…` hooks own request state, effects, mutations and late-result guards (no JSX). Section and page views compose and render loading, empty, error and content states and never call a service directly. Shared components take explicit props and callbacks and own only private interaction state. A function that calls a React hook is a component or a `use…` hook, never a `…Handler`. |
| FR2 | **Style foundation.** `main.scss` (imported once by `App.js`) is the only file that emits global CSS. Theme custom properties move to `_theme-properties.scss`, imported by `main.scss`. Dashboard modules import only `styles/foundation`, which holds mixins and no CSS output, and never `styles/main`. |
| FR3 | **No hard-coded CSS** in files this plan creates or moves: colors only through custom properties or palette mixins; type only through the typography mixins; spacing, radius, shadow and z-index only through the new tokens; breakpoints only through `respond-to(sm \| md \| lg)` (480, 768 and 1024px, the three widths the client already uses most); no `!important`; no static inline `style`. Zero, `1px` borders and percentages are allowed. Any other literal needs a `/* token-exempt: <reason> */` comment on its line. A test enforces this. |
| FR4 | **Shared components.** New common components: `Button`, `TabBar`, `PageHeader`, `StatCard`, `StatusBadge` and `DataState` (loading, empty, error with retry, content). Reuse `GoogleIcon`, `OrganicDecoration`, `FloatingNavBar` and `DeleteConfirmationDialog`. No dashboard file defines its own button, tab, header, badge, stat card or loading/empty/error styling. |
| FR5 | **Theme.** One `dashboard-theme` mixin, built like `market-theme` from existing palette variables, sets `--theme-*` on the dashboard page. Sections and shared components read `--theme-*` or take a documented `variant`; none hard-codes a palette. |
| FR6 | **Design language.** NetZero's green organic palette, glassmorphism cards through the glassmorphism mixins, `OrganicDecoration` behind the page, Material Symbols through `GoogleIcon` (decorative icons hidden from assistive technology), Thai labels, the typography scale and the `_buttons.scss` and `_forms.scss` mixins. Status colors come from new semantic status tokens, which also fix the status-badge mixins. Lessons from the Glocal review of 2026-12-17: keep a visible `:focus-visible` outline on every control, at least 4.5:1 text contrast on colored buttons and badges, `aria-hidden` decorative icons, real tab semantics, and an empty state distinct from a failure. |
| FR7 | **Boundary.** Hosted panels (`components/dashboard/*` and `components/community/*`, including the released community page and members panels) keep their styles in this plan, except lines it changes. Their findings in 4.2 are a separate follow-up plan, which can start now that the community-profiles branches are merged. |

### 4.2 NetZero client review findings (2026-12-17)

Files the dashboard reuses or moves. First reviewed on branch `community-profiles-client`, then rechecked on `main` at `453f415` after the release.

| # | Finding | Evidence | Handled by |
| --- | --- | --- | --- |
| N1 | 58 modules import `styles/main`, so each re-emits the global reset, body rules, the Google Fonts import, utilities, `:root` properties and keyframes. | `pages/SellerDashboard/SellerDashboard.module.scss`, `pages/EventDashboard/…`, `pages/CommunityManagement/…`, `pages/MyOrders/…` and 54 others | FR2 for moved files; others follow-up |
| N2 | The status-badge mixins use `--semantic-success`, `--semantic-success-light`, `--semantic-warning` and `--semantic-warning-light`, which are not defined, so badges built on them get no colors. | `styles/_buttons.scss` lines 427–472 | FR6 tokens |
| N3 | No spacing, radius, shadow, z-index or breakpoint tokens exist; modules repeat raw values (for example 71 `@media (max-width: 768px)` and 29 at 480px). | `styles/*.scss`; dashboard modules use up to 20 raw radii each | FR3 tokens and `respond-to` |
| N4 | The newest community panels add a parallel palette: `#2e7d4f` (11 uses) instead of `--primary-color-2` `#2e7d32`, `#b3261e` instead of `--error-dark` `#c62828`, and new greys. `SellerStatsPanel` uses off-palette `#667eea` and `#9c27b0`. | `components/community/*/*.module.scss` (16–20 raw colors each), `GlocalListingEditor`, `SellerStatsPanel` | FR7 follow-up |
| N5 | The page header, title, subtitle, tab bar, content and no-access styles are copied across the Seller, Event and Community pages. | `Header`, `TabContainer`, `TabButton`, `UnauthorizedContainer` in the three page modules | FR4 `PageHeader`, `TabBar`, dashboard access notice |
| N6 | `EventDashboardHandler` calls `useAuth` and `useEffect` but is not a hook. | `pages/EventDashboard/EventDashboardHandler.js` | FR1, when moved |
| N7 | Stat cards are built twice with different markup and colors. | `SellerStatsPanel.jsx` (unused), `EventStatsPanel.jsx` | `StatCard` for new code; panels follow-up |
| N8 | `FloatingNavBar`'s `seller` and `events` themes exist only as classes in its own module; there is no shared theme for the dashboards. | `FloatingNavBar.module.scss` | FR5 |
| N9 | The released community page panel builds its own sub-tab bar (`role="tablist"`) without arrow-key support; the release record lists tab keyboard support as open. | `components/community/CommunityProfilePanel/CommunityProfilePanel.jsx` line 203 | FR7 follow-up (`TabBar`) |

## 5. Goals, non-goals and anti-goals

**Goals:** one place for each person's work; every action the rules give them is reachable; old links keep working.

**Non-goals:** new rights or roles; granting the seller label; changing the server's product creation rules; events on Glocal; changing the members panel or community page editor beyond hosting them; redesigning existing panels.

**Anti-goals** (a failure even if everything else works):

- A section shows for someone the server refuses in every case, such as Events for a plain member.
- A late result from a previous account, community or event appears in the current one.
- One account's private list is shown to the next account in the same tab.
- An old bookmark or in-app link to the old pages breaks.
- A count is shown that the server did not provide.

## 6. Dependencies and order

- Met on 2026-12-17: the `community-profiles` and `community-profiles-client` branches are merged to `main` and released with `4b15dae` ([release record](../../server/architecture-logs/code-changes/2026-12-17-community-profiles.md)). Implementation starts from `main` at `453f415` or later. The Community section hosts the released members panel (keyed by member id) and community page panel.
- The dashboard needs no server release; it ships with a client release.

## 7. Verification

Hook and component tests for each new section; routing tests per person (signed out, plain account, seller, member, head, admin, legacy `community_head`); the full CI script, which includes the client build. DC5's route test and MySQL check already run on `main`. A browser walk-through with the development role accounts is a manual check.

## 8. Left to the builder

Navigation layout (side list or tabs, and its mobile form), icons, card visuals and column order within tables, all within FR1–FR6.
