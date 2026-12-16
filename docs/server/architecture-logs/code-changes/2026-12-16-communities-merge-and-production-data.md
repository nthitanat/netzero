# Communities: merge, production schema and Glocal catalog data

**Date** 2026-12-16 Asia/Bangkok
**Status** Merged to `main` and pushed: NetZero `ccda890`, Glocal `af3e6bb`. The production database has the pending schema upgrades and the Glocal catalog data. Production code is not deployed: the NetZero API and client still run `6567d0d` (2026-11-14), and production Glocal still reads its bundled catalog.
**Plan and design** [Communities design](../../implementation-plans/2026-12-16-communities-and-glocal-products-design.md) (section 11 holds the user's decisions) · [Server development result](2026-12-16-communities-server-dev.md) · [Client development result](../../../client/architecture-logs/code-changes/2026-12-16-communities-client-dev.md) · [Glocal development result](../../../../../glocal-project/docs/client/architecture-logs/code-changes/2026-12-16-glocal-netzero-catalog-dev.md)

## User decisions (2026-12-16)

- Glocal's two event items (Business Matching trip, Mega Fair booth) are NetZero events, not products. Glocal does not show NetZero events; that would be a separate feature.
- In production, the 9 Glocal products that already exist as NetZero products (12, 14–19, 31, 32) get a Glocal listing and their community. NetZero's live price, stock and Thai text apply. ManeeManao is the only new product.
- The 5 communities Glocal references without an entry are named from Glocal's product text (canonical presets 10–14). Admins can correct the names.
- No community members in production yet. Heads or admins add them, with consent, after the NetZero release.

## Merge

| Repository | Result |
| --- | --- |
| NetZero | `communities` and `communities-client` fast-forwarded into `main`, then pushed. The candidate was tested in a separate worktree: the CI script (deployment tests, architecture checks, server 258/258, chat server, client 80/80, client build) and the MySQL-backed tests 43/43. The worktree run found that the presets test still expected 9 communities; fixed in `475c396`. |
| Glocal | `communities` fast-forwarded into `main`, then pushed. The CI script passed in a separate worktree: deployment checks, typecheck, tests and build. |

Development data: events 9001 (Business Matching, TOGA) and 9002 (Mega Fair, Index Creative Village), status `completed`, each with its Glocal cover as thumbnail and poster. Products 9001 and 9002 are gone from the development seed and database. Communities 10–14 are canonical presets with their real names. Glocal's local legacy map no longer lists the two event items, so their old links go to the showroom.

## Production database

| Step | Result |
| --- | --- |
| Backup | A MySQL 8.4.5 `mysqldump` taken through an SSH tunnel to this Mac at 16:30, in `~/NetZero-production-backups/2026-12-16-163013-before-communities-mysql84/`, with exact row counts and SHA-256 sums. Row counts did not change during the dump. A first dump at 16:18, in `~/netzero-backups/2026-12-16-161819-before-communities/` on the host and copied to this Mac, was written by the host's MariaDB client and does not restore into MySQL 8.4 (see the findings). |
| Restore check | The 16:30 dump restored into a disposable MySQL 8.4.5 container; all 28 tables match production's row counts. |
| Rehearsal | On that restore, all five files below applied, and a second run of the data file was refused. |
| Apply | Through the tunnel with the MySQL 8.4.5 client, after a preflight confirming that production's row counts still matched the backup: `2026-11-17-event-management.sql`, `2026-11-17-product-image-retirements.sql`, `2026-11-17-chat-survey-operation-receipts.sql`, `2026-12-16-communities.sql`, `2026-12-16-glocal-catalog-data.sql`. |
| Data | 14 communities. Products 12, 14–19, 31 and 32 have their community and a published listing. ManeeManao is product 45 (owner admin 11, stock 0, price 0, price on request on Glocal). Events 4 (Business Matching) and 5 (Mega Fair) are `inactive`, with no organizer account. Nothing existing was removed or overwritten. |
| Images | Six files under `/srv/netzero`: cover and thumbnail for product 45, and thumbnail and poster for events 4 and 5. Owner and modes match the existing images, and checksums match the sources in `glocal-project/public/images/products/`. |
| Live check | Through `https://engagement.chula.ac.th/netzero-api` (old code): health 200; products 45 and 12 and their images 200; events 1, 4 and 5 and their images 200; both lists include the new items; the Thai text is intact. |

## Findings

1. **Events table drift.** Production's `events` predates the canonical table. `status` is `enum('active','inactive','cancelled')` instead of `('active','cancelled','completed')`, `event_date` and `registration_deadline` are `DATE`, and `created_at`/`updated_at` have no default; `products` and `events` are `utf8mb3`. The data file therefore writes the two events as `inactive`, with explicit timestamps. The API on `main` validates only `active`, `cancelled` and `completed`, so reconcile this in a reviewed upgrade before the API release. Nothing was changed here.
2. **Host dump tool.** The host's `mysqldump` and `mysql` are MariaDB 10.11 clients. Their dumps write values for the generated column `product_images.fixed_role`, which MySQL 8.4 rejects on restore. [`scripts/backup-onprem.sh`](../../../../scripts/backup-onprem.sh) uses the host's `mysqldump`, so its backups need a MySQL 8.4 client (for example the `mysql:8.4.5` image) before they can be relied on.
3. **Image copy incident.** The first copy attempt sent the archive bytes into the remote shell as commands, because zsh joined two inputs. The lines failed. Checks of the home folder and `/srv/netzero` found nothing written, and the extraction that followed found no existing target files.

## Not done

- **Code release.** Deploy the NetZero API and client from `main` (Jenkins `netzero-prod`). The schema now meets the API's startup check. Resolve finding 1 first, and the design (P16) asks for staging before production.
- **Rest of rollout step 4.** The 11 `community_head` accounts, communities for the other products, and `EVENT_COMMUNITY_REQUIRED`.
- **Production Glocal.** After the API release, switch Glocal to the NetZero source, with the legacy map `prod-001=12,prod-002=14,prod-003=15,prod-004=16,prod-005=17,prod-006=18,prod-007=19,prod-008=32,prod-009=31,prod-010=45`.
- **Canonical seed.** The canonical seed files for products, events and listings do not yet match production's data. Section 5 of the design updates them after step 4.
