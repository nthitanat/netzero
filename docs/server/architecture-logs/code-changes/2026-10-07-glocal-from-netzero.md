# Retire NetZero Glocal frontend ownership

**Date:** 2026-10-07 Asia/Bangkok  
**Status:** Local implementation and focused static/isolated checks complete; production routing cutover remains pending.

Glocal frontend source, public assets, client guides and container/deployment ownership have moved to ASEM `asemlll-platform`. [The ASEM canonical outcome](../../../../../../ASEM/asemlll-platform/docs/server/architecture-logs/code-changes/2026-10-07-glocal-from-netzero.md) owns the cross-repository implementation, source-transfer evidence, local runtime evidence and remaining rollout gates; [the approved plan](../../../../../../ASEM/asemlll-platform/docs/server/implementation-plans/2026-10-07-glocal-from-netzero.md) records the migration contract.

NetZero development Compose no longer defines `glocal-client` or its dependency volume. Its existing MySQL/API/chat/NetZero-client services and persistent database volume are preserved. Startup defaults to NetZero plus its backend; `none` still starts the backend only. Native/deployment helpers reject retired `glocal`/`both` selections before configuration, Docker or SSH actions and direct operators to ASEM. NetZero publication and recovery target only `/netzero/`; the retained public `/glocal/` static tree is outside this deployment's ownership.

NetZero still owns Glocal authentication/check-in APIs, SurveyMonkey integration, users, database/storage and the existing `/courses` bridge. The public development environment example adds exact `localhost`/`127.0.0.1:3022` browser origins and retains legacy `3002` during transition. No backend behavior, data, private environment or provider configuration changed in this retirement implementation.

Verification passed: 19 disposable-host deployment tests, actual HTTP CORS preflights using the restrictive production-mode allowlist, shell syntax, development/production example Compose quiet validation and whitespace checks. The deployment fixtures verify the supported target matrix, fail-before-connect retired selections, unchanged Glocal directory content/inode, NetZero-only publication and rollback, public readability under a private umask, upload preservation, and selected lifecycle behavior. Compose lists four development services and retains `netzero-dev-mysql-data`.

These static/isolated checks do not establish browser/provider or production acceptance. Source revisions must be published in a coordinated order; remote path/project/port/routing and old automation callers must be reviewed before rollout. Keep the existing static Glocal tree and previous static releases for first-cutover recovery; no archive, dependency volume or persistent data is pruned automatically.
