# Production image root and metadata backfill

**Date:** 2026-10-01 Asia/Bangkok  
**Status:** Complete; live storage and metadata verified

## Authorized scope

Move production uploads and all existing subdirectories from the deployed checkout's `netzero-server/files` to `/srv/netzero`, retain development `./files`, and index available product/event photos into the live image tables. Preserve public URLs and gallery numbers. Update only configuration, persistence/backup procedures, and schema prerequisites needed for this task.

## Plan

1. Inspect live mounts, files, image schemas, parent IDs, and current switches. Complete: 32 files (7.8 MB), empty image tables, and no `products.next_gallery_image_number`; APIs healthy.
2. Prepare production bind/configuration and backup-root changes; test development and absolute-root behavior. Complete: both Compose files validate; 23 server suites/84 tests and 15 deployment tests pass; new/legacy backup extraction and same-filesystem guard pass.
3. Make and verify private database/file recovery copies on a separate machine before live changes. Complete: private server snapshot copied off host; all 32 image checksums match and all 18 database tables restore in isolated MySQL. No regular separate backup filesystem is currently mounted on the server.
4. Pause main-API writes, copy/verify the complete upload tree, add the missing gallery allocation column, and run the idempotent import. Complete: 26 product rows, zero event rows, zero missing files, six known files for deleted products retained; rehearsal and live import each ran twice without duplicates/version changes.
5. Recreate only the main API with the new root, verify indexed photos and health, then retire the old active upload location while retaining a recovery copy. Complete: `/srv/netzero` is mounted at the same container path; all 26 public image responses match stored bytes and MIME; main/chat health and both frontends return 200; old tree moved into the private server snapshot.
6. Record tested live outcomes, recovery paths, and remaining operational limitations; update handoff indexes and the existing deployment guide. Complete: [result](../architecture-logs/code-changes/2026-10-01-production-image-root-and-backfill.md) and [requested storage rule](../architecture-logs/rule-updates/2026-10-01-production-image-root.md).

## Constraints

No full database seed/reset, frontend rebuild, chat service update, or deletion of unmatched files. Backfill required the additive canonical gallery counter column. Keep secrets and raw production data out of repository records. Production read/upload switches retain their existing false values; this task changes storage and indexes available files. Source changes are uncommitted locally and on the host; commit/push them before another repository-refresh deployment.
