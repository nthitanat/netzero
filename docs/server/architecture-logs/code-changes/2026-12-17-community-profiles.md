# Community profiles and the NetZero-only Glocal catalog

**Date** 2026-12-17 Asia/Bangkok
**Status** Merged to `main`, pushed and released to production: NetZero `4b15dae` (API and client), Glocal `ec36420`. Production NetZero holds the nine imported Glocal community pages and their images, and community image uploads are on. Production Glocal reads communities, products and all their images only from NetZero.
**Plan and design** [Design](../../implementation-plans/2026-12-17-community-profiles-and-glocal-netzero-only-design.md) (U1–U11 are the user's decisions) · [Server plan](../../implementation-plans/2026-12-17-community-profiles-server-implementation.md) · [NetZero client plan](../../../client/implementation-plans/2026-12-17-community-profiles-client-implementation.md) · [Glocal plan](../../../../../glocal-project/docs/client/implementation-plans/2026-12-17-glocal-netzero-only-catalog.md) · [Shared image pipeline rule](../rule-updates/2026-12-17-shared-image-pipeline.md)

This is the one record for the server, the NetZero client and Glocal. The client and Glocal indexes link here.

## What changed

| Part | Result |
| --- | --- |
| NetZero schema | New `community_profiles`, `community_images`, `community_timeline_items`, `community_videos`, `community_links` and the generic `image_retirements`. `community_members` reworked: own `id`, nullable `user_id` (profile-only people), `is_leader`, `show_on_glocal`, photo, `linked_by`/`linked_at`. Upgrades `2026-12-17-events-production-drift.sql` and `2026-12-17-community-profiles.sql`; canonical seed files 28–35. |
| NetZero API | Editor routes for profile, images, timeline, videos, links and members (admins and heads), including account linking without acceptance (U5). Public `GET /api/v1/glocal/communities` and `/:slug` (`Cache-Control: public, max-age=60`). Products, events and communities share one upload and serving pipeline with versioned image URLs. |
| Import | `scripts/importGlocalCommunities.js` imports Glocal's bundled communities through the normal services. Without `--replace` it only inserts rows and creates files. |
| NetZero client | New "หน้าชุมชน" tab in community management: profile text, cover, gallery, timeline, videos, links and Glocal settings. The members panel handles profile-only people, account linking, member photos and the show-on-Glocal flag. |
| Glocal | Reads the showroom, community list and community pages only from NetZero. Bundled `communities.json`, `products.json` and their image folders are deleted, and `GLOCAL_CATALOG_SOURCE` is gone. It accepts only image URLs under `GLOCAL_CATALOG_NETZERO_PUBLIC_BASE_URL`. A missing image shows the one local placeholder, `public/images/placeholder.svg`. Old `prod-…` links redirect to NetZero product ids. Events are not shown on Glocal (a later phase). |

## Checks before release

- NetZero CI script on `4b15dae`: deployment 21, architecture and conventions 179, server 539/539, chat 30/30, client 252/252, client build compiled. MySQL-backed tests 263/263.
- Jenkins CI: `netzero-main` #7 on `4b15dae` and `glocal-main` #6 on `ec36420`, both successful.
- Development end to end, through the Glocal HTTPS proxy:
  - The import created 9 profiles, 134 images, 9 leaders, 4 timeline items and 8 non-public links, with all 9 pages published. A rerun changed nothing.
  - All nine Glocal community pages show only NetZero images.
  - Old product links redirect, and an unknown slug returns 404.
  - The editor API's checks passed: version conflict 409, upload and serving, refused cover delete, and 403 for another community.
- Every task was reviewed, and the final whole-branch reviews were clean after one fix wave each (NetZero `c6e83c0..4b15dae`, Glocal `778e983..ec36420`).

## Production

| Step | Result |
| --- | --- |
| Backup | `~/NetZero-production-backups/2026-12-17-155549-before-community-profiles/` on this Mac. It holds a MySQL 8.4.5 dump, exact row counts for 32 tables, a list of the 38 files under `/srv/netzero`, and SHA-256 sums. Fresh counts and file lists were taken again right before the import. |
| Rehearsal | Restored into a disposable MySQL 8.4.5 container in the Bangkok time zone. Both upgrades applied, and no existing row count changed. Event and product values were identical after normalizing dates. A second apply changed nothing. |
| Schema | Both upgrades applied to production. `product_image_retirements` had 0 rows and was dropped empty, per the plan's rule. The previous API (`6567d0d`) stayed healthy on the new schema. |
| API and client release | Jenkins host runner `deploy-all` at `4b15dae`. The previous frontend is kept in `.netzero-releases/20261217T085758Z-3859418`. |
| Import | Source `~/glocal-import-55f7d39` on the host (Glocal `55f7d39`, 164 checksums verified), actor admin 11. The dry run reported 0 communities that already had a profile. The real run inserted profiles 9, images 134, members 17 (9 shown leaders, 8 hidden people, C13), timeline items 4 and links 8. It added no product images, because all 10 mapped products already had them. A rerun inserted nothing. |
| Files | `/srv/netzero` went from 38 to 172 files, and every new file is under `communities/`. Each existing file kept its size, time, inode and SHA-256. `staging/` is empty. |
| Rows | Only the five community tables grew. Every other table's count is unchanged. |
| Uploads switch | `COMMUNITY_IMAGE_UPLOADS_ENABLED=true` was appended to `/www/netzero-deploy/.env.production`, with the previous file saved under `~/netzero-env-backups/` on the host. The API was redeployed with `deploy-backend`, and `check` passed. |
| Glocal release | The three catalog settings were appended to `/www/glocal-client/.env.production`, with the previous file saved under `~/.local/state/glocal-next-production/`. `stage-next` built `glocal-next:ec36420…-385606009395a7cc`. The candidate runs in `bff-v1` mode on `127.0.0.1:5091` from release folder `~/.local/state/glocal-next-production/bff-ec36420.5yCToI5D/`, using the existing sign-in secrets in place. `render-next-site.py` changed only the Glocal `proxy_pass` ports: 5090 to 5091, and the asset fallback 5089 to 5090. The candidate passed `nginx -t`, was installed against the snapshot hash and reloaded gracefully. The release folder holds the snapshot, the candidate and `promotion.json` (hashes `38f350d9…` to `f79125f9…`). |
| Live checks | NetZero API: health 200; 9 communities; 134 of 134 image URLs return 200 `image/*`. Glocal: `check-next.sh … bff-public` passes; all 9 community pages return 200 with only NetZero image URLs and no bundled paths; the showroom shows 8 NetZero images; `prod-001` goes to `/showroom/12` and `prod-evt-001` to `/showroom`; an unknown community returns 404. NetZero, ASEM and Jenkins keep their status codes, and both Jenkins `check` actions pass. |

## Findings

1. **Proxy body limit.** `location /netzero-api/` on the shared nginx sets no `client_max_body_size`, so nginx's 1 MB default applies, while the API accepts 10 MB (`MAX_FILE_SIZE`). A 2 MB request gets nginx's 413, and the editor shows "This file is too large." Community photos over about 1 MB fail until the proxy limit is raised. Raising it is a change to the shared engagement site, left to the owner.
2. **Showroom count.** The showroom lists only available products, as before. Products 14 and 45 are out of stock in NetZero, so 8 of the 10 published products show.
3. **Gaps in Glocal's source.** These did not import, and editors can add them:
   - 12 referenced files did not exist: the Chula market's gallery and timeline photos, and the member and timeline photos of Dot Dot and TOGA.
   - The three Hmong member photos are 0-byte files.
   - 8 contact values were placeholders or not `https://` addresses.
4. **Folder owner.** The API container runs as root, so `/srv/netzero/communities` and `staging` are owned by root. Products and events stay owned by `adminroot`. Files are world-readable, so backups as `adminroot` still work.
5. **Glocal render order.** The renderer re-appends the managed Glocal block at the end of the HTTPS server. This moved the Engagement CI block above it, unchanged. All of these are prefix, exact or named locations, so matching is the same.
6. **Accepted drift (C16).** Two production timestamp columns keep their production types and only gained defaults.

## Recovery

- **Database.** Use the backup above. The upgrades only add, except for dropping the empty retirement table.
- **Glocal.** The previous release still runs on 5090. Restore `nginx-site-before.conf` from the release folder, guarded by the candidate hash, then syntax-check and reload. The previous release ignores the new settings.
- **Uploads switch.** Remove the appended line and run `deploy-backend` again.

## Rulings made during execution

Recorded in the execution ledgers. These matter beyond the code:

- Heads can read an archived community's editor page, but every write is refused.
- While a page is published, a save that would leave it with no tagline or no story is refused.
- Changing a link's kind to phone or email makes it non-public unless the request says otherwise.
- A member photo is replaced in place, and its version goes up.
- `/communities/my` returns `memberId` and `showOnGlocal`.
- `--product-map` only adds a cover to a product with no images, and never replaces one.
- The first production import had to report 0 communities that already had a profile.
- Covers can be replaced but not removed, because publishing needs one.
- On Glocal, LINE ids and other non-`https` link values show as plain text.
- The About page's campus banner (Unsplash) is page content, not a placeholder, and stays.

## Not done

- **Proxy limit (finding 1).** Raise `client_max_body_size` for `/netzero-api/` to at least the API's 10 MB.
- **Production editor walk-through.** No signed-in check of the editor or member panel was done in production, and no browser walk-through of the new UI was done anywhere.
- **Member self-service.** Members can't yet edit their own profile in the UI; a head or admin does it.
- **Deferred minor items:**
  - No sweep for leftover staging or orphaned files after a crash.
  - `/communities` can redirect to a page that has just been unpublished (for up to 60 seconds).
  - Glocal's unavailable state returns 200 (consider `noindex`).
  - The client plan still quotes the old fixed upload message.
  - Code-quality items in the client profile panel: duplicated form helpers, `act()` warnings, tab keyboard support.
  - An intermittent route-suite socket failure to watch in CI.
- **Old container.** Glocal `glocal-next-5089` still runs but nginx no longer sends traffic to it. Stop it when the 5090 fallback is no longer needed.
