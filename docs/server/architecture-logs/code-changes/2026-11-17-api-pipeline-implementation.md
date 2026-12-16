# NetZero API pipeline implementation

**Date** 2026-11-17 Asia/Bangkok  
**Status** Merged into `main` on 2026-12-16 after the repository CI script and a live local authentication run passed. Required event schema upgrades applied to workspace development on 2026-11-18. Staging and production rollout are pending.  
**Baseline** Committed on 6567d0d54747 and verified in a separate worktree before the merge. [Shared verification](../../../../../docs/server/architecture-logs/code-changes/2026-12-16-auth-runtime-and-pipeline-verification.md).

The [API pipeline plan](../../implementation-plans/2026-11-17-api-pipeline-reliability-and-security.md) owns the rollout. The [Products plan](../../implementation-plans/2026-11-17-products-api-reliability-and-security.md) owns the marketplace changes and performance targets. NetZero retains general-architecture revision 277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c. The explicitly linked cb12176d2800744641bec459e8a6ea892cccecc878c740e99e8be4cbce744dd8 release supplied the authentication evidence checklist.

## Implemented locally

| Area | Change and verification boundary |
| --- | --- |
| Both Express apps | The shared lifecycle correlates requests with generated IDs, deadlines, disconnect signals and route-template logs. Both mysql2 runners bound acquisition and statements, release late acquisitions, roll back before commit, discard unsafe connections and preserve confirmed writes. Auth transitions can finish under their existing protocol without a request cancellation context. |
| Architecture and CI | The [inventory](../../../../tests/architecture/routeInventory.txt) captures 130 explicit registrations in both apps, ordered bootstrap middleware, nested routers, feature gates and named handlers. Express also supplies implicit HEAD and CORS preflight behavior. CI checks syntax, Prettier formatting, naming, relative import casing, direct dependencies and route drift. The [66 legacy entries](../../../../tests/architecture/legacyDeviations.json) are indexed by wave. They include untouched formatting and inherited filename or dependency exceptions. The narrow pre-upload service call bridges transport and stored ownership. |
| Products | Lists, detail, galleries and uploads use the configured public image mount. Missing media uses private JSON errors and valid ranges retain the binary contract. Independent Products image flags inherit the global settings. An admitted write uses one transaction and captures its response before commit. Limits include search input, page size, optional offset, actor upload quota, aggregate multipart bytes and independent upload slots. |
| Product files | Stored authorization runs before parsing and again before reserving gallery IDs and publishing. Fixed replacements and product deletions record retirement when enabled. The worker checks current references before removing due generated paths. Failed attempts clean staged files and preserve candidate files when commit acknowledgement is uncertain. Multer is pinned to 2.5.0 for upload fixes. [Maintainer release notes](https://github.com/expressjs/multer/releases/tag/v2.5.0). |
| Products browse | A bounded filter-options response contains categories, a truncation flag and an empty regions array. The existing Marketplace client still uses the paged catalog. The offset cap is opt-in during the client transition. |
| Events and reservations | The stored organizer and local admins may manage events. Joining grants membership only. Event stock requires confirmed assignments at active events. Deletion rejects outstanding assigned stock or active reservations. Reservation writes pass the request context and capture response snapshots before commit. Membership history requires the account owner or admin. Attendance rosters require the organizer or admin. |
| Federation and users | Federation routes use named validation and controller handlers. The independent code review traced the proof, origin, cookie, redirect and feature-gate paths. The existing bearer, auth and session suites provide regression coverage. |
| Surveys, Glocal and Chat | Main survey responses and analytics require admin access. Chat survey history is paged and the public history and detail projection excludes raw AI output and answers. Stored product owners and admins can read full detail. Chat provider work has separate capacity and time budgets. An enabled authenticated operation key persists an evaluation receipt, which can be retrieved after the product is deleted. Glocal lookups have bounded provider I/O, retain completed check-ins during stale refreshes and acknowledge a supported webhook after local processing. |
| Diagnostics | Process health stays independent of DB or provider capacity. Public DB diagnostics return redacted reachability. Connection echo requires admin credentials and only echoes selected request headers. Startup checks the event membership schema and enabled feature storage. |

Each app owns its runtime implementation inside its Docker build context. The main public mount uses the configured API URL and the Chat client base uses the existing production client setting. Proxy rewriting and trust settings require topology verification in staging. [Deployment guide](../../DOCKER-AND-DEPLOYMENT-GUIDE.md#api-pipeline-rollout-prerequisites).

## Authentication applicability

| Control | Owner and evidence |
| --- | --- |
| Verified actor and role | Token verification stays with each app's JWT profile and auth middleware. The server suites exercise wrong profiles, wrong recipients and invalid claims. The isolated HTTP fixture used signed tokens from three test actors for upload, event and attendee checks. |
| Stored ownership and field scope | Products authorizes before staging and under its mutation lock. Event administration uses the stored organizer and the verified local admin role. Chat selects private survey detail using the product owner or admin. Main surveys scope response and analytics reads to admins. The fixtures exercise denial and authorized reads by distinct accounts. |
| Client and browser binding | Existing admission, federation origin checks, confidential client proofs and browser proofs stay on their designated paths. Existing auth suites cover token verification and session replay. A staged proxy and cross-service federation recheck remain required. |
| Loss of reply and security transitions | The runner cancels opted-in pre-commit work. The session service retains its commit-before-error replay protocol. The fixture exercised rollback after a real statement and eviction during a held lock. Cross-service browser recovery remains part of staging acceptance. |

## Isolated evidence

The [MySQL fixture](../../../../tests/pipeline/mysql.test.cjs) starts a fresh socket-only database and uses synthetic accounts, stubbed AI and a temporary upload root. The final run used MySQL 8.0.43 and passed 10 tests including the parent test. Under a held Products row lock, six writes completed after release and six returned the expected 503. An unrelated detail request finished in 9 ms while the lock was still held. This is a single contention case.

The suite also passed schema readiness, SQL rollback and eviction, membership uniqueness, event authorization and stock checks, chunked upload rejection with zero staged files, valid image ranges, deferred retirement, monotonic Glocal state and durable Chat receipts with one provider invocation. The [architecture and lifecycle tests](../../../../tests/architecture/) passed 17 cases. The main API ran 157 tests and the Chat package passed its two service suites and 30 Node tests.

The full Jenkins script passed in a clean disposable copy of the candidate. It ran 21 deployment tests and 14 client tests and built the frontend with warnings. Both example Compose configurations validated. The auth middleware regression now loads the real verifier configuration with disposable public keys and a fixed fixture clock.

Run the disposable suite with a local MySQL binary by setting NETZERO_TEST_MYSQLD to its path and running the fixture with node --test.

## Workspace development startup recovery (2026-11-18)

The main API reached the persistent local `netzero_dev` schema on MySQL 8.4.5 but failed startup with `PIPELINE_SCHEMA_NOT_READY`. It lacked `events.organizer_user_id`, and the existing `unique_user_event` index was non-unique. The membership preflight found no duplicate groups; both event tables were empty.

The pre-upgrade logical backup was checksummed and restored to an isolated MySQL 8.4.5 container. Row counts matched across all 27 tables before and after rehearsing the two event upgrades. After applying the same upgrades to `netzero_dev`, metadata confirmed the nullable organizer column, its foreign key with `ON DELETE SET NULL`, and the unique membership key. All table row counts still matched. The pre-upgrade dump and checksum were retained in the workspace's private local development backup area.

After restarting the main API on port 3021, the startup check passed and `/health`, `/db-test`, and `/api/v1/events?limit=1` returned HTTP 200. The image retirement and Chat survey receipt flags were off and their optional upgrades were left pending. This was a local schema recovery and smoke test. [Operator procedure](../../DOCKER-AND-DEPLOYMENT-GUIDE.md#development).

## Release decisions and outstanding acceptance

- Assign organizers to legacy events from verified records before rollout. Historic events without an assignment are admin-managed. A separate delegated-manager relationship requires an approved source of authority.
- Confirm intended legacy Products creator roles and writable fields, and agree on public owner and location fields with catalog consumers. The new filter endpoint is ready for client integration. The receipt contract is opt-in, and current Chat client submissions have no operation key.
- Rehearse the additive schema upgrades and rollback with verified recovery copies on MySQL 8.4.5. Repeat production-representative p95, pool, provider, upload and SQL plan comparisons, including candidate indexes and cursor pagination. Keep the Products offset cap optional until measured compatibility passes.
- Test actual proxy mounts, forwarded headers, disconnects, private cache isolation, compression and provider retry behavior. Confirm delivery with SurveyMonkey. Verify storage flags and retain unconfirmed image candidates until metadata reconciliation. [Provider callback contract](https://api.surveymonkey.com/v3/docs).
- Complete the per-route consumer, data and effect audit for the remaining families and resolve the legacy convention entries as each wave migrates. The static inventory records registered handlers and middleware. Service decisions, deployed proxy behavior and public field policy require review and behavioral evidence.
