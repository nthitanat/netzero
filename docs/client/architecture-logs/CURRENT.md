# NetZero client architecture handoff

**Updated:** 2026-12-30 Asia/Bangkok

- LINE LIFF redesign: built on branch `liff-redesign`, not merged and not released; needs a phone check. [Result](code-changes/2026-12-30-liff-redesign.md).

- LIFF contact fields and "Continue with LINE only" and the connect link on My reservations: released to production 2026-12-27 (NetZero `b83b6d6`, Glocal `79a3808`). [Canonical server-owned result](../../server/architecture-logs/code-changes/2026-12-27-line-buyer-contact-details.md).

- LIFF order pages under `/liff/` (in-memory session, no inline script) and the website's LINE link section are merged to `main` on 2026-12-18, not released. [Canonical server-owned result](../../server/architecture-logs/code-changes/2026-12-18-line-assistant-phase1.md).

- The community page editor ("หน้าชุมชน" tab) and the reworked members panel are released to production with `4b15dae`: profile-only people, account linking, member photos and the show-on-Glocal flag. No browser walk-through was done. [Canonical server-owned result](../../server/architecture-logs/code-changes/2026-12-17-community-profiles.md).

- Shared image pipeline rules (server-owned): controller admission, one file store, versioned image URLs and the image budget. [Rule record](../../server/architecture-logs/rule-updates/2026-12-17-shared-image-pipeline.md).

- Communities client (rollout step 3) is built and tested in development on branch `communities-client`: membership-based menus with the `community_head` fallback, community selectors, dashboards grouped by community, community management and the Glocal listing editor. Unit and build checks pass; the browser walk-through is not verified. Merged to `main` on 2026-12-16; released to production with `4b15dae` on 2026-12-17. [Development result](code-changes/2026-12-16-communities-client-dev.md), [canonical server-owned result](../../server/architecture-logs/code-changes/2026-12-16-communities-server-dev.md), [merge and production result](../../server/architecture-logs/code-changes/2026-12-16-communities-merge-and-production-data.md).

- The Products API review links storefront request reductions to OWASP checks for public catalog fields, filter options and cache safety. [Canonical server-owned audit](../../server/architecture-logs/code-changes/2026-11-15-products-api-concurrency-review.md#owasp-plan-audit).

- The published NetZero UI completed Login with ASEM, and Glocal completed independent NetZero registration and login. [Verification results](../../../../docs/server/architecture-logs/code-changes/2026-11-15-federation-feature-security-verification.md).

- The NetZero frontend builds from this workspace checkout for local federation. [Shared integration outcome](../../../../docs/server/architecture-logs/code-changes/2026-11-12-federation-main-checkout-integration.md).

- Shared identity Phase 0: Audit/baseline/design-check evidence only; no runtime or production acceptance. [Root canonical record](../../../../docs/server/architecture-logs/code-changes/2026-11-10-federation-phase0.md).

- Shared general-architecture `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c` and Superpowers 7.0.1 bridge adopted; NetZero technical rules and exceptions retained. [Canonical NetZero adoption](../../server/architecture-logs/rule-updates/2026-11-10-superpowers-bridge-adoption.md). Glocal frontend ownership is now [the sibling repository](../../../../glocal-client/docs/GENERAL_ARCHITECTURE.md); historical ASEM transfer evidence remains historical.

- Historical Glocal frontend transfer to ASEM; NetZero retains authentication/check-in APIs and its `/courses` bridge. [NetZero retirement outcome](../../server/architecture-logs/code-changes/2026-10-07-glocal-from-netzero.md), [ASEM canonical outcome](../../../../asemlll-platform/docs/server/architecture-logs/code-changes/2026-10-07-glocal-from-netzero.md).

- Historical development Docker defaults: the former both-client startup has been superseded; NetZero now starts only its frontend plus backend. [Canonical server-owned result](../../server/architecture-logs/code-changes/2026-10-01-development-default-clients.md), [requested rule](../../server/architecture-logs/rule-updates/2026-10-01-development-default-clients.md).

- Shared image-storage rule: production uses `/srv/netzero`, development keeps `./files`; existing public image URLs and gallery IDs are preserved. [Canonical server-owned rule](../../server/architecture-logs/rule-updates/2026-10-01-production-image-root.md).

- NetZero and Glocal production frontend publication: both public pages and main assets returned 200 after the server-owned staging-permission fix. [Canonical deployment result](../../server/architecture-logs/code-changes/2026-10-01-deployment-public-permissions.md).
- Glocal course entry point: NetZero client `/courses` route and navigation bridge added; client build passed. [Result](code-changes/2026-09-30-glocal-courses-link.md).
- Historical Glocal import into NetZero: prior client build evidence is retained; current frontend source/deployment belongs to the sibling Glocal repository. [Canonical cross-stack result](../../server/architecture-logs/code-changes/2026-09-30-glocal-monorepo-migration.md).
- Pagination contract: client collection paging and server decimal-string bindings tested. [Canonical cross-stack result](../../server/architecture-logs/code-changes/2026-09-24-pagination-fix.md), [rule](../../server/architecture-logs/rule-updates/2026-09-24-pagination-contract.md).
- Client/server docs layout: migration complete. [Canonical cross-stack result](../../server/architecture-logs/code-changes/2026-09-30-client-server-doc-layout.md), [rule update](../../server/architecture-logs/rule-updates/2026-09-30-client-server-doc-layout.md).

Load only relevant linked records and inspect the actual client state before resuming work.

- [Production Jenkins installation](../../../../asemlll-platform/docs/server/architecture-logs/code-changes/2026-11-12-jenkins-pipelines.md) records the NetZero frontend build and publication action.

[Canonical implementation record](../../../../docs/server/architecture-logs/code-changes/2026-11-10-federation-implementation.md)
