# NetZero server architecture handoff

**Updated:** 2026-12-27 Asia/Bangkok

- LINE bot messages, cards, menu and AI replies are Thai only: released to production on 2026-12-27 (API `bfa5478`), with the bot's first rich menu. The LIFF order pages are still English. [Result](code-changes/2026-12-27-line-bot-thai.md).

- LINE buyer contact details are built and tested on branch `line-buyer-contact` (2026-12-27), not merged or released: optional phone number, address and LINE ID for LINE-only buyers, shown to sellers. Needs a schema upgrade before the API. [Result](code-changes/2026-12-27-line-buyer-contact-details.md).

- One source for product facts, released to production on 2026-12-22 (NetZero `aec51d1`, Glocal `fb447f7`): products hold the facts, Thai text and one of 7 category codes; listings hold the English copy, published and pinned (admin only). The six old listing columns are dropped, and the data matches the backup. [Canonical result](code-changes/2026-12-18-product-single-source.md).

- LINE product assistant Phase 1 is built, tested and merged to `main` on 2026-12-18, and is on in production (`LINE_ASSISTANT_ENABLED=true`): signed webhook, read-only AI (real-model evaluation 20/20), LINE sign-in with buyer-only accounts, connect/undo, and LIFF order pages. The host nginx block for `/netzero/liff/` is installed. Open decision: whether deactivating a LINE-only account blocks a new one. [Canonical result](code-changes/2026-12-18-line-assistant-phase1.md).

- Glocal dashboard phase 2, NetZero part, released to production on 2026-12-18: API at `3430b43` through the host runner's `deploy-backend` (free products: a `willing` product may be created at price 0). Product photo gate: after a verified backup, `PRODUCT_IMAGE_METADATA_READS_ENABLED`, `PRODUCT_IMAGE_METADATA_UPLOADS_ENABLED` and `PRODUCT_IMAGE_RETIREMENT_ENABLED` are true; the global image switches stay false. Glocal `cbe4ed1` followed; through it a production product with a shrunk phone photo and a gallery photo was created, edited and deleted, and an 886 KiB photo reached NetZero (404 for a missing product, no 413). Retired files wait for a manual `scripts/cleanupImages.js` run (no cron). Open item: the `/netzero-api/` proxy keeps nginx's 1 MB body limit. [Canonical Glocal-owned result](../../../../glocal-project/docs/client/architecture-logs/code-changes/2026-12-18-glocal-dashboard-phase2.md#production).

- Glocal dashboard phase 1, NetZero part, released to production on 2026-12-18: website and API at `6766ed8` through the host runner's `deploy-all`, before Glocal `9c5120a`. `eecdb65`: a request with a Glocal-session access token skips the per-address API budget and counts against a per-account budget instead (`GLOCAL_SESSION_RATE_LIMIT_MAX`, default 600 per 15 minutes). `ceb80fd`: NetZero's "leave event" no longer throws after the server succeeded (`ApiCache.keys()`). No settings change: the Compose default gives 600. Engagement-CI `netzero-main` #10 passed: server 639, client 254, build. [Canonical Glocal-owned result](../../../../glocal-project/docs/client/architecture-logs/code-changes/2026-12-17-glocal-dashboard-phase1.md).

- Courses from NetZero are released to production. NetZero `c815e62` serves the course categories, courses and course images, and holds Glocal's 3 courses in 3 categories, imported only as additions (production payloads equal development's). Glocal `6f6d6b9` reads courses only from NetZero; only articles stay bundled. Open item: raise the catalog budget before about 20 public courses. [Canonical result](code-changes/2026-12-17-courses.md).

- Community profiles and the NetZero-only Glocal catalog are released to production. NetZero `4b15dae` runs the profile tables, editor and public catalog APIs, with the nine Glocal community pages and 134 images imported only as additions. Community uploads are on. Glocal `ec36420` reads only from NetZero. Open item: the `/netzero-api/` proxy keeps nginx's 1 MB body limit. [Canonical result](code-changes/2026-12-17-community-profiles.md).

- Shared image pipeline rules for products, events and community images: controller admission, one file store, versioned URLs, image budget, generic retirement and four layer allowances. [Rule record](rule-updates/2026-12-17-shared-image-pipeline.md).

- Communities server (rollout steps 1–2) is built and tested in development on branch `communities`: community tables, community rights across products, events and reservations, the communities, listing and public Glocal catalog APIs, and Glocal's dummy catalog as development data. A step 4 rehearsal passed in development. [Development result](code-changes/2026-12-16-communities-server-dev.md), [client result](../../client/architecture-logs/code-changes/2026-12-16-communities-client-dev.md). Merged to `main` and pushed on 2026-12-16. The production database has the pending upgrades, the 14 communities, Glocal listings on 9 existing products, ManeeManao (45) and Glocal's two event items as events 4 and 5. The code was released with `4b15dae` on 2026-12-17, after the events drift upgrade. [Merge and production result](code-changes/2026-12-16-communities-merge-and-production-data.md), [release](code-changes/2026-12-17-community-profiles.md).

- The local Products retest compares timed reads, image delivery, write races, admission limits, and query plans against November 15. [Retest and differences](code-changes/2026-11-18-products-api-local-retest.md).

- Both API apps use the common request lifecycle and CI convention check. Merged into `main` on 2026-12-16; it covers Products, event authorization, federation routes, surveys and diagnostics. Released to production with `4b15dae` on 2026-12-17, without a separate staging run. Required event upgrades restored startup on the persisted workspace database. [Implementation and verification](code-changes/2026-11-17-api-pipeline-implementation.md).

- The Products API review records local and production benchmarks and an OWASP audit of the proposed changes, including resource limits, authorization, image delivery and cache safety. [Products API review](code-changes/2026-11-15-products-api-concurrency-review.md) · [OWASP plan audit](code-changes/2026-11-15-products-api-concurrency-review.md#owasp-plan-audit).

- NetZero buyer setup, proof-based linking, independent local auth, refresh replay protection and chat verification ran locally and in production. [Verification results](../../../../docs/server/architecture-logs/code-changes/2026-11-15-federation-feature-security-verification.md).

- [Jenkins auth deployment contract](code-changes/2026-11-14-jenkins-auth-deploy-contract.md): the helper accepts the revised production environment and preserves the optional frontend flag. The deployment suite passed locally.

- NetZero's local handoff accepts direct Glocal JSON submissions with the existing browser proof and confidential exchange. [Shared implementation outcome](../../../../docs/server/architecture-logs/code-changes/2026-11-13-glocal-netzero-react-forms.md).

- The NetZero API, chat and frontend build from this workspace checkout for local federation. [Shared integration outcome](../../../../docs/server/architecture-logs/code-changes/2026-11-12-federation-main-checkout-integration.md).

- [Production Jenkins installation](../../../../asemlll-platform/docs/server/architecture-logs/code-changes/2026-11-12-jenkins-pipelines.md): frontend and API actions installed. The production checkout must be reconciled before backend releases.

- Both local NetZero APIs use workspace MySQL by default. Docker and native connections verified. [Workspace cutover outcome](../../../../docs/server/architecture-logs/code-changes/2026-11-12-default-shared-local-database.md).

- Shared identity Phase 0: Audit/baseline/design-check evidence only; no runtime or production acceptance. [Root canonical record](../../../../docs/server/architecture-logs/code-changes/2026-11-10-federation-phase0.md).

- Shared general-architecture `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c` and Superpowers 7.0.1 bridge adopted; NetZero technical rules and exceptions retained. [Canonical NetZero adoption](rule-updates/2026-11-10-superpowers-bridge-adoption.md). Glocal frontend ownership is now [the sibling repository](../../../../glocal-client/docs/GENERAL_ARCHITECTURE.md); historical ASEM transfer evidence remains historical.

- Historical Glocal frontend retirement to ASEM: 19 isolated deployment tests, strict HTTP CORS checks and Compose/syntax checks pass. That historical record does not describe the current standalone Glocal deployment. [NetZero outcome](code-changes/2026-10-07-glocal-from-netzero.md), [ASEM canonical outcome](../../../../asemlll-platform/docs/server/architecture-logs/code-changes/2026-10-07-glocal-from-netzero.md).

- Historical development Docker defaults: both clients originally started without profiles; Glocal ownership and that default were superseded by the 2026-10-07 ASEM migration. [Result](code-changes/2026-10-01-development-default-clients.md), [requested rule](rule-updates/2026-10-01-development-default-clients.md).

- Production images copied into development: 32 source files verified, five unrelated local files preserved (37 total); all 26 production metadata rows copied exactly into the canonical seed and running development database. Local image APIs and canonical/optional fixture replays pass. [Result](code-changes/2026-10-01-production-images-to-development.md).

- Production image root/backfill: live `/srv/netzero` bind verified, 26 product photos indexed, zero event photos available, six files for deleted products retained. All indexed public images and API health pass. Source edits must be committed/pushed before another deployment. [Result](code-changes/2026-10-01-production-image-root-and-backfill.md), [requested storage rule](rule-updates/2026-10-01-production-image-root.md).

- Frontend deploy 403: private build-file permissions were corrected in the staged public builds. Both frontends deployed successfully; public pages/assets and backend health returned 200. [Result](code-changes/2026-10-01-deployment-public-permissions.md).
- Production image table recovery: `product_images` and `event_images` were created from the canonical seed; existing parent schemas stayed unchanged and affected event/product reads returned 200. The user waived a backup for this limited operation. [Result](code-changes/2026-09-30-production-image-table-recovery.md).
- Client/server documentation split completed; root workflow folders retired. [Result](code-changes/2026-09-30-client-server-doc-layout.md), [rule update](rule-updates/2026-09-30-client-server-doc-layout.md).

- Historical repository architecture skill retired at the user's request; the current shared-skill adoption above supersedes non-adoption routing while retaining NetZero's guide authority. [Result](code-changes/2026-09-30-retire-general-architecture-skill.md), [rule update](rule-updates/2026-09-30-retire-general-architecture-skill.md).

- Historical Glocal import into NetZero: original local/fresh-checkout verification is retained; current frontend ownership is the sibling Glocal repository. [Result](code-changes/2026-09-30-glocal-monorepo-migration.md).

- Production seed refresh: blocked on VPN; requested live emails/names, events, and other populated tables remain unexported. [Checkpoint](code-changes/2026-09-28-full-production-seed-checkpoint.md).
- Development seeds: disposable-MySQL replay tested; initializer and targeted reset exist, but restart/reset verification and synchronization remain pending. Canonical users are disabled/anonymized placeholders, not production logins. [Seed result](code-changes/2026-09-28-production-derived-seeds.md), [active dev-only accounts](code-changes/2026-09-28-development-role-accounts.md), [seeding plan](../implementation-plans/database-seeding-plan.md).
- Image metadata: live storage/backfill and off-host restore verification completed; read/upload switches remain false. Operator steps now live in the existing deployment guide; broader switch cutover remains pending. [Live result](code-changes/2026-10-01-production-image-root-and-backfill.md), [original implementation](code-changes/2026-09-25-image-metadata.md).
- Production backup destination: still pending. [Backup hardening](code-changes/2026-09-24-image-backup-hardening.md).
- Deployment guide refresh: completed static/Compose checks. [Result](code-changes/2026-09-28-docker-deployment-guide-refresh.md).
- Prior completed work and rule history: [archived index](2026-09-29-index-history.md); load relevant records only.

Follow repository instructions for resume and records. Existing uncommitted work may predate these logs; verify the actual files.

[Canonical implementation record](../../../../docs/server/architecture-logs/code-changes/2026-11-10-federation-implementation.md)
