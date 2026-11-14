# Production image root and live metadata backfill

**Date:** 2026-10-01 Asia/Bangkok  
**Status:** Live migration complete; source changes uncommitted

## Result

Production uploads now reside in `/srv/netzero`, outside `/www/netzero-deploy`, and the main API binds that directory at `/srv/netzero`. Its private production environment sets the same upload root. Development retains `./files`. The complete original tree, including empty event directories and six unmatched product photos, moved to the new active location. The old active `netzero-server/files` directory was removed from the checkout and retained under the private recovery snapshot.

Live `product_images` contains 26 newly indexed rows: 20 thumbnails, one cover, and five gallery images. Live `event_images` remains empty because neither event directory contained a photo. Six readable thumbnails belong to product IDs no longer present in `products`; they remain in storage, were excluded from the foreign-key-backed index, and were not pruned. The audit reports zero missing references and exactly these six unreferenced files.

The live `products` table lacked `next_gallery_image_number`. Added only the canonical `INT UNSIGNED NOT NULL DEFAULT 1` column using an instant additive ALTER. Existing gallery numbers 1–5 for product 8 remain unchanged and its next counter is 6. Other schema/data seeding was not performed. Both import passes preserve version 1 and produce the same 26 rows. Read/upload switches remain false as before; metadata-backed binary lookup works without enabling the broader read/upload cutover.

## Code and operator changes

- `docker-compose.prod.yml`: absolute host/container bind with `create_host_path: false`, so an absent production directory fails instead of creating an empty mount.
- `.env.production.example` and `netzero-server/src/config/env.js`: production root `/srv/netzero`; development default `./files` retained. The local private production setting was also updated for later deployments.
- `scripts/backup-onprem.sh`: archive the configured upload root; use a checksummed layout marker for new relative-root archives; retain verification support for previous `files/` archives and the separate-filesystem guard.
- `docs/server/DOCKER-AND-DEPLOYMENT-GUIDE.md`: existing operator guide updated with storage/import prerequisites, audits, recovery, and backup layout. `docs/GENERAL_ARCHITECTURE.md` describes the user-requested environment split.

The running application image was reused; its existing adapters and importer already support absolute roots. Only the main API was recreated. Chat and frontend builds were unchanged. An initial remote Compose invocation consumed the remainder of the streamed shell script after adding the column, extending the main-API pause. The continuation explicitly closed container stdin, completed both imports, and resumed the main API successfully.

## Verification

- Private full database/image snapshot copied to a separate machine before mutation; restored 18 tables, 24 products, and three events in isolated local MySQL 8.0; all 32 image SHA-256 checksums match.
- Rehearsed the additive column/import twice against that restored snapshot before the live rollout. Both rehearsal and live audit: 26 rows, zero missing files, six unreferenced files, zero removed.
- Complete host tree comparison preserved relative paths, ownership, permissions, and modification times. All 32 checksums match at `/srv/netzero`. Live Docker inspection shows exactly the new upload bind.
- All 26 public image endpoints return 200, the detected `image/jpeg` MIME type, expected size, and bytes identical to the stored file. Legacy `.png` filenames contain JPEG bytes and were preserved.
- Gallery JSON preserves `[1,2,3,4,5]`; the next number is 6. Product/event/recommended-event reads return 200; an absent event image returns 404. Main/chat health and public NetZero/Glocal pages return 200; both API containers are healthy.
- Local server: 23 suites, 84 tests pass. Deployment: 15 tests pass. Both Compose files, shell syntax, configured-root archive selection, new/legacy extraction, separate-filesystem rejection, environment defaults, and whitespace checks pass. Server route tests needed local port access outside the filesystem/network sandbox.

## Recovery and remaining state

Server snapshot: `/var/backups/netzero-image-migration-20261001` (private permissions), containing the original full database dump, image archive/checksums, previous environment/Compose files, import logs, and `previous-upload-tree`. Off-host verified copy: `/private/tmp/netzero-production-image-recovery-20261001`; this temporary location is not a scheduled durable backup destination. No secrets or raw database dump are stored in repository records.

For a configuration rollback, stop the main API, restore the old upload tree from `previous-upload-tree` to the checkout's `netzero-server/files`, restore the previous private environment/Compose files, and recreate only the main API. The additive image rows remain valid because their relative paths are unchanged; avoid restoring the full database over newer live transactions without separately reviewing that recovery.

Local and host source edits are uncommitted. The normal deployment refresh resets the checkout from remote `main`; commit/push this change set before another deployment so the old mount is not restored. The regular mounted backup destination and broader metadata read/upload switch cutover remain pending.
