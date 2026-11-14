# Production image files and metadata to development

**Date:** 2026-10-01 Asia/Bangkok  
**Status:** Complete; local files, seed replay, database, and API verified

## Authorized scope

Download the current production `/srv/netzero` image tree into local development `netzero-server/files`, copy the live production `product_images` metadata into its owning seed file, and apply that metadata to the running local development database. Preserve unrelated local files, fixtures, database records, and earlier uncommitted work. Production is read-only for this task.

## Plan

1. Inspect local image files, development containers, parent product IDs, image keys, and gallery counters. Complete: seven existing files, empty local `product_images`, all production parent IDs present, and product 8 counter already 6.
2. Export production image metadata and file/checksum archive privately; create recovery copies. Complete: 26 image rows and 32 files exported without changing production data; all local originals, affected seed files, and products/image tables backed up privately.
3. Download/extract files while preserving paths and modification times. Complete: 32 source files verified by SHA-256, size, and exact modification time; two overlapping local paths backed up (only one differed), five unrelated local files unchanged; total local tree has 37 files.
4. Update the owning per-table seed and applicable optional fixture definition. Complete: canonical `16-product_images.sql` holds all 26 source rows/fields; development `04-product_images.sql` repeats them duplicate-safely before its preserved local fixture.
5. Import into the running local database within a checked transaction. Complete: all 26 rows match every exported field, including production IDs/timestamps; all 26 local API binary-image responses match bytes and MIME; gallery numbers remain 1–5 and next counter 6; API health returns 200 with upload root `./files`.
6. Test canonical and optional fixture seed replay and update records. Complete: canonical seed has 26 images; canonical plus development fixtures and standalone development replay each produce 27 product images/two event images; temporary test databases removed. [Result](../architecture-logs/code-changes/2026-10-01-production-images-to-development.md).

## Remaining state

Source/seed/documentation changes remain uncommitted along with the earlier production storage change. After verification, the user chose to keep this as a one-time import. No durable future-sync rule or automatic synchronization was added.
