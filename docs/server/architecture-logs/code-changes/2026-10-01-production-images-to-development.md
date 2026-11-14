# Production image files and table copied to development

**Date:** 2026-10-01 Asia/Bangkok  
**Status:** Complete; seed/documentation changes uncommitted

## Result

Downloaded the current production `/srv/netzero` tree into local `netzero-server/files`, preserving all 32 files, relative paths, hashes, sizes, and exact modification times. Development remains configured for `UPLOAD_DIR=./files`. Five local files outside the production path set remain unchanged, giving 37 local files total. Two paths overlapped; both originals were backed up before copying, and only the product 15 thumbnail differed in content.

Copied all 26 production `product_images` rows into the previously empty running development table. All required parent products already existed. The transaction checked the empty target, parent IDs, downloaded sizes, and complete resulting row equality before committing. All source fields were retained, including primary IDs, product IDs, roles, gallery numbers/order, relative paths, actual MIME type, size, modification timestamp, version, and creation/update timestamps. The product 8 gallery counter remains 6. No local user/product/event data was replaced and production database/upload contents were unchanged.

## Seed and guide changes

- `netzero-server/sql/seed/insert/16-product_images.sql`: the explicitly requested static production snapshot replaces the comment-only file; 20 thumbnails, one cover, and five gallery images. Generated `fixed_role` is omitted from inserts because MySQL derives it.
- `netzero-server/sql/seed/dev/insert/04-product_images.sql`: repeats the same 26 rows with `INSERT IGNORE` for standalone optional fixture replay, then retains the local product 1 image fixture. Canonical-then-development replay does not duplicate the production rows.
- Existing product seed counters already preserve gallery numbers 1–5 and next allocation 6, so their contents were not changed.
- `netzero-server/sql/seed/README.md` and server seeding plan describe the approved metadata snapshot, separately copied ignored binaries, and replay behavior. The existing Docker/deployment guide links the snapshot's fixture guidance; this record documents the one-time checked local import.

This is the user's approved static image preset snapshot, extending the existing approved production-derived user/product seed exception. It does not create automatic production synchronization. Production had no event photos; its six photos for deleted product IDs were copied as files and were not inserted into `product_images`. Unrelated local product/event image fixtures remain available on disk and in the optional fixture definitions.

## Verification

- Export archive/metadata checksums verified; all 32 production files match locally by SHA-256, size, and exact modification time. Restored nanosecond source modification times separately because the initial archive stored only whole seconds.
- Running development `product_images`: exact equality across every exported column for all 26 rows, preserving primary IDs and timestamps.
- All 26 image routes through the running local API return 200 with matching bytes, MIME, and size. Gallery JSON retains `[1,2,3,4,5]`; next counter is 6. Product list and API health return 200; runtime upload root is `./files`.
- Fresh canonical CREATE/INSERT replay in a temporary local database produces 26 product image rows. Adding optional development INSERT files produces 27 product images and two event images, with no production duplicates. A separate standalone development replay produces the same 27/two counts. Both temporary databases were dropped.
- All five non-overlapping local files retain their original hashes and modification times. The replaced differing thumbnail is preserved in the private recovery copy.
- SQL/source whitespace checks pass. No application code changed in this task; verification focused on data equality, real binary responses, files, and seed replay.

## Recovery and handoff

Private local recovery: `/private/tmp/netzero-development-images-recovery-20261001`, containing all seven original local image files, original affected seed/README files, a local file manifest, and a dump of the pre-import `products`/`product_images` tables. Private staging snapshot: `/private/tmp/netzero-production-images-sync-20261001`. These temporary locations are operator recovery copies for this operation, not scheduled backups. Raw dumps and private exports are outside repository records.

Source changes remain uncommitted. The earlier production-root change still needs committing/pushing before another repository-refresh deployment. After testing, the user chose to keep this as a one-time import. No durable future-sync rule or automatic synchronization was added.
