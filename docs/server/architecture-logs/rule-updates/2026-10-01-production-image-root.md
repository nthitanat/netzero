# Environment-specific image storage root

**Date:** 2026-10-01 Asia/Bangkok  
**Authorization:** User explicitly requested production `/srv/netzero` and unchanged development `./files` in this task.

Production product/event uploads persist outside the deployed repository at `/srv/netzero`, bound at the same absolute container path. Development retains `./files` under `netzero-server`. Database image paths stay relative to the configured upload root and public `/api/v1` image URLs/gallery identifiers remain compatible. Backups follow `UPLOAD_DIR` rather than a checkout-specific directory.

The shared upload guidance in `docs/GENERAL_ARCHITECTURE.md` describes the split; the existing server Docker/deployment guide owns the mount, migration, audit, and backup procedures. [Implementation and verification](../code-changes/2026-10-01-production-image-root-and-backfill.md).
