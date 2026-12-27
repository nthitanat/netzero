# NetZero server implementation plans

**Updated:** 2026-12-18 Asia/Bangkok

- [LINE buyer contact details](2026-12-27-line-buyer-contact-details-implementation.md) — released to production 2026-12-27 (NetZero `b83b6d6`, Glocal `79a3808`) (canonical cross-stack plan): optional phone, address and LINE ID for LINE-only buyers, shown to sellers.
- [One source for product facts](2026-12-18-product-single-source-design.md) — released to production 2026-12-22 (canonical cross-stack record, [plan](2026-12-18-product-single-source-implementation.md), [result](../architecture-logs/code-changes/2026-12-18-product-single-source.md)): NetZero products hold all facts and Thai text, Glocal listings only the English copy, published and pinned.
- [LINE and web product assistant](2026-12-17-line-and-web-product-assistant-design.md) — design approved 2026-12-18 (canonical cross-stack record). [Phase 1 plan](2026-12-18-line-assistant-phase1-implementation.md): the LINE bot with a read-only AI, LINE sign-in with buyer-only accounts and connect/undo, and LIFF order pages under `/liff/`. Built, tested and merged to `main` on 2026-12-18, switched off; go-live (Task 25) open. [Result](../architecture-logs/code-changes/2026-12-18-line-assistant-phase1.md). Phase 2 (assistant on the websites) and Phase 3 (retire `netzero-chat-server`) not started.
- [Glocal dashboard design](../../../../glocal-project/docs/client/implementation-plans/2026-12-17-glocal-dashboard-design.md) (Glocal owns it) — NetZero's part, the per-account budget for Glocal-session calls (section 6.2) and the `ApiCache.keys()` fix, was released to production on 2026-12-18 (`6766ed8`), before Glocal phase 1. [Result](../../../../glocal-project/docs/client/architecture-logs/code-changes/2026-12-17-glocal-dashboard-phase1.md).
- [Glocal dashboard phase 2 design, section 6](../../../../glocal-project/docs/client/implementation-plans/2026-12-18-glocal-dashboard-phase2-design.md#6-glocal-server-routes) (Glocal owns it) — NetZero's part: the free-product rule (section 6.1, price 0 allowed for a `willing` product on create) is built on branch `free-product-create` and not yet released; the product photo upload switch (section 6.2) stays off in production until the [Products API plan](2026-11-17-products-api-reliability-and-security.md)'s gate is run. [Result](../../../../glocal-project/docs/client/architecture-logs/code-changes/2026-12-18-glocal-dashboard-phase2.md).
- [Communities, community members and Glocal products](2026-12-16-communities-and-glocal-products-design.md) — proposed design for review: community and member tables, community-based rights for products and events, removal of the `community_head` user role, and Glocal reading products from NetZero. Revised after the same-day code audit; O1–O6 decided.
- [Communities server implementation](2026-12-16-communities-server-implementation.md) — rollout steps 1–2 on branch `communities`, Glocal's dummy catalog as development data, and a step 4 rehearsal in the development database. Built and tested in development ([result](../architecture-logs/code-changes/2026-12-16-communities-server-dev.md)); client and Glocal plans follow.
- [NetZero API pipeline reliability and security](2026-11-17-api-pipeline-reliability-and-security.md) — local lifecycle and CI standardization in both APIs. Route-family acceptance and rollout remain in progress.
- [Products API first rollout](2026-11-17-products-api-reliability-and-security.md) — local server candidate for images, write admission and filter options. Storefront integration and staging remain open.

- Glocal React forms for independent NetZero sign-in and registration use the local handoff JSON contract. [Shared plan](../../../../docs/server/implementation-plans/2026-11-13-glocal-netzero-react-forms.md).

- [Production Jenkins pipeline](2026-11-12-jenkins-pipeline.md) — installed with a verified read-only default action.

- [Courses API proposal](2026-11-12-courses-api.md) — draft for review, covering relational course, section, lesson and content tables, public catalog reads and a follow-on for authenticated enrollment.

- Shared identity Phase 0: Prepared for review; application implementation not started. [Root contracts](../../../../docs/server/implementation-plans/2026-11-10-federation-phase0-contracts.md), [execution tasks](../../../../docs/server/implementation-plans/2026-11-10-federation-execution.md).

- Proposed Login with ASEM, buyer enrollment and independent local sessions. Sections 8.3 and 8.4 own local JWT safeguards. Section 8.4.6.7 adds NetZero-hosted local authentication and a client-bound Glocal handoff with readiness independent of ASEM SSO. [Root direct SSO plan](../../../../docs/server/implementation-plans/2026-10-27-shared-identity-federation.md).

- [Glocal frontend migration to ASEM](../../../../asemlll-platform/docs/server/implementation-plans/2026-10-07-glocal-from-netzero.md): local implementation/static-isolated checks complete; canonical ASEM outcome records runtime evidence and remaining production cutover gates.

- [NetZero server architecture audit](2026-10-03-netzero-server-architecture-audit.md): audit saved; four proposed candidates, with Event stock lifecycle recommended first. Candidate selection and behavior decisions remain pending; implementation has not started.

- [Development Docker default clients](2026-10-01-development-default-clients.md): historically complete; superseded by Glocal migration to ASEM and NetZero-only frontend startup.

- [Production images to development](2026-10-01-production-images-to-development.md): complete; 32 source files downloaded and 26 production rows verified in the seed/running development database; optional fixture replays pass.

- [Production image root and backfill](2026-10-01-production-image-root-and-backfill.md): complete and live-verified; development keeps `./files`, production uses `/srv/netzero`, and 26 valid product photos are indexed. Commit/push source edits before another deployment.

- [Public frontend permissions](2026-10-01-deployment-public-permissions.md): complete; the 403 permission fix passed the deployment suite and a live frontend-only rollout.
- [Production image table recovery](2026-09-30-production-image-table-recovery.md): complete; two missing image tables created from the canonical seed, existing parent schemas unchanged, affected API routes verified.
- [Client/server docs layout](2026-09-30-client-server-doc-layout.md): complete; server owns the canonical cross-stack migration record.

- [Retire repository architecture skill](2026-09-30-retire-general-architecture-skill.md): complete; the docs guide is NetZero's architecture authority.

- [Glocal monorepo migration](2026-09-30-glocal-monorepo-migration.md): historical import verification retained; current frontend ownership is ASEM.

- [Architecture guide relocation and plan workflow](2026-09-28-architecture-guide-and-plan-workflow.md): completed. The guide and existing database plan moved; active references were checked.
- [Database seeding workflow](database-seeding-plan.md): partly implemented. Development restart/reset verification and live synchronization remain pending; see [architecture status](../architecture-logs/CURRENT.md).
- [Docker deployment guide refresh](2026-09-28-docker-deployment-guide-refresh.md): completed. The existing guide now matches the split stacks, remote script, and backup workflow; static and Compose checks passed.
- [Architecture and deployment guide ownership](2026-09-28-architecture-deployment-guide-ownership.md): completed. The general guide owns architecture and data rules; the Docker guide owns deployment procedures.

For server implementation tasks, resume a relevant plan or create a task-specific plan here before code changes. Keep steps and status current. Cross-stack plans have one primary owner, with links from the client index when client work is affected. Tested outcomes belong in `docs/server/architecture-logs/`.
