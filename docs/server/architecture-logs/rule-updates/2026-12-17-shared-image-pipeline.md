# Shared image pipeline rules

**Date:** 2026-12-17 Asia/Bangkok
**Scope:** NetZero server image rules and layer allowances. Server-owned record; the client records link to it.
**Authority:** The user approved implementation of the [community profiles design](../../implementation-plans/2026-12-17-community-profiles-and-glocal-netzero-only-design.md) (section 6) on 2026-12-17, following its [implementation plan](../../implementation-plans/2026-12-17-community-profiles-server-implementation.md). The rules live in the [Images section](../../../GENERAL_ARCHITECTURE.md#images) of the architecture guide.

## What changed

- **One pipeline.** Product, event and community uploads and reads share one chain, one file store, one retirement table and one URL builder. Before this, products had their own upload parser, quota, admission middleware and retirement table, and each resource had its own storage code.
- **Admission is a controller function.** The upload chain is `privateNoStore → authenticateToken → imageUploadQuota → validateRequest → <Controller>.admit…Upload → createImageUpload → controller`. The product exception (`productUploadAdmission.js` importing `ProductService`) is gone, and `APPROVED_BOUNDARY_EDGES` in the convention check is empty.
- **Shared store.** `src/adapters/imageFileStore.js` prepares (Sharp validation and re-encode, no EXIF) and commits by hard link, never replacing a file. Callers stage under the upload root through `src/config/uploadRoot.js`.
- **Versioned URLs.** `imageUrl` builds `…?v=<version>`; validators accept the optional `v` and ignore it.
- **Image budget.** Image `GET`, `HEAD` and `OPTIONS` have their own per-IP limit, `IMAGE_RATE_LIMIT_MAX` (default 2000). `cors` answers preflights before admission in the real server.
- **Retirement.** `image_retirements` (resource `product` or `community`) replaces `product_image_retirements`; `IMAGE_RETIREMENT_ENABLED` turns it on, with the product override kept; `scripts/cleanupImages.js` replaces the product-only script.
- **Community visibility and locks.** Public community images follow the community's and the member's visibility; profile writes lock community, heads, member, profile, then image rows.

## Layer allowances added

| Allowance | Reason |
| --- | --- |
| Adapters may import adapters | The resource storage adapters use the shared file store. Moving the store to `config` would put file I/O in configuration. |
| Adapters may import `config/uploadRoot.js` | One definition of the upload and staging roots, read on each call so tests and operators can change it. |
| `utils/denseOrder.js` | Builds one reorder `UPDATE` from an allow-listed table name and validated ids; it runs nothing. |
| `utils/imageVersionQuery.js` | One Joi schema for the optional `v` on every image read route. |

The convention check's dependency table gained `adapters → adapters`. The other three need no table change.

## Limits

Document and check results only. Rollout steps, settings and the Glocal import are in the [deployment guide](../../DOCKER-AND-DEPLOYMENT-GUIDE.md); the plan's tasks hold the test evidence.
