# NetZero client implementation plans

**Updated:** 2026-12-30 Asia/Bangkok

- LINE LIFF redesign: [design](2026-12-30-liff-redesign-design.md), [plan](2026-12-30-liff-redesign-implementation.md). Released to production 2026-12-31; still needs a phone check.
- [LINE buyer contact details](../../server/implementation-plans/2026-12-27-line-buyer-contact-details-implementation.md) — released to production 2026-12-27 (NetZero `b83b6d6`, Glocal `79a3808`) (canonical cross-stack plan): optional phone, address and LINE ID for LINE-only buyers, shown to sellers.
- Client part of the server-owned [LINE and web product assistant design](../../server/implementation-plans/2026-12-17-line-and-web-product-assistant-design.md): Phase 1 LIFF pages under `/liff/` (Reserve, My reservations, connect and undo) and the website's LINE link section are Tasks 20–24 of the server-owned [Phase 1 plan](../../server/implementation-plans/2026-12-18-line-assistant-phase1-implementation.md). Built and merged to `main` on 2026-12-18, not released. [Canonical server-owned result](../../server/architecture-logs/code-changes/2026-12-18-line-assistant-phase1.md). Phase 2 chat panel not started.
- Community page editing (text, images, timeline, videos, links) and member profiles without accounts: [client plan](2026-12-17-community-profiles-client-implementation.md), [server-owned design](../../server/implementation-plans/2026-12-17-community-profiles-and-glocal-netzero-only-design.md). In progress.
- [One dashboard for every role](2026-12-17-role-dashboard-design.md) — moved to Glocal on 2026-12-17: the user wants the dashboard in the Glocal client, managing NetZero data through Glocal's server and eventually replacing these pages. The [Glocal dashboard design](../../../../glocal-project/docs/client/implementation-plans/2026-12-17-glocal-dashboard-design.md) is now the canonical record; this design's rights rules carry over. Its phase 1 was released on 2026-12-18 ([result](../../../../glocal-project/docs/client/architecture-logs/code-changes/2026-12-17-glocal-dashboard-phase1.md)). The NetZero-client plan is stopped: it and its Tasks 1–8 stay unmerged on branch `role-dashboard` as reference. Its "leave event" fix (`ApiCache.keys()`) was released in NetZero `6766ed8`.
- Membership-based menus, community selectors, community management pages and the Glocal listing editor: built and tested in development on branch `communities-client` ([result](../architecture-logs/code-changes/2026-12-16-communities-client-dev.md)). [Client plan](2026-12-16-communities-client-implementation.md), [server-owned communities design](../../server/implementation-plans/2026-12-16-communities-and-glocal-products-design.md#8-netzero-client-changes).
- Client API transport, cache and retry checks are covered by the proposed [NetZero API pipeline plan](../../server/implementation-plans/2026-11-17-api-pipeline-reliability-and-security.md#task-1-establish-the-shared-request-lifecycle).
- Marketplace loading and public catalog response changes are proposed in the Products API reliability and security plan. [Storefront tasks](../../server/implementation-plans/2026-11-17-products-api-reliability-and-security.md#task-4-replace-the-storefront-catalog-walk-with-compact-requests).

- Shared identity Phase 0: Prepared for review; application implementation not started. [Root contracts](../../../../docs/server/implementation-plans/2026-11-10-federation-phase0-contracts.md), [execution tasks](../../../../docs/server/implementation-plans/2026-11-10-federation-execution.md).

- Proposed Login with ASEM and independent sessions. Section 8.4.6 gates full-pair renewal and logout. Phase 1 uses standalone NetZero entry. Phase 4 prepares a Glocal-bound local handoff and full logout reports each issuer's result. [Root direct SSO plan](../../../../docs/server/implementation-plans/2026-10-27-shared-identity-federation.md).

- [Glocal frontend migration to ASEM](../../../../asemlll-platform/docs/server/implementation-plans/2026-10-07-glocal-from-netzero.md): local implementation/static-isolated checks complete; canonical ASEM outcome records runtime evidence and remaining production cutover gates.

- [Development Docker default clients](../../server/implementation-plans/2026-10-01-development-default-clients.md): historically complete; superseded by Glocal migration to ASEM and NetZero-only frontend startup. Server owns the canonical plan.
- [Glocal course route](2026-09-30-glocal-courses-link.md): complete; NetZero has a `/courses` entry point to the Glocal catalog.
- [Glocal monorepo migration](../../server/implementation-plans/2026-09-30-glocal-monorepo-migration.md): historical import verification retained; current frontend ownership is ASEM. Server owns the canonical cross-stack plan.
- [Client/server docs layout](../../server/implementation-plans/2026-09-30-client-server-doc-layout.md): complete; server owns the canonical cross-stack plan.

For client implementation, keep plans and tested outcomes under `docs/client/`. Cross-stack work links to its primary owner's record rather than duplicating it.

[Production Jenkins plan](../../server/implementation-plans/2026-11-12-jenkins-pipeline.md) covers the frontend release action.
