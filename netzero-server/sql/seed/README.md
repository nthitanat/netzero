# Canonical `netzero` seed

For each of the 51 shared database tables, `create/` contains one `CREATE TABLE` file and `insert/` contains one table-specific preset file with the same numbered filename. A table without operator-managed presets has an INSERT file containing only a comment. Numeric prefixes give the foreign-key-safe creation order; `00-communities.sql` comes first because products, events and community tables refer to it, and `29-community_images.sql` precedes `31-community_members.sql` and the other community tables that refer to its images; `37-courses.sql` follows `36-course_categories.sql`, and `41-course_sections.sql` and `44-course_mini_contents.sql` refer to `courses` and so follow it. The six LINE assistant tables (`line_account_links` (45) to `assistant_conversations` (50)) refer to `users` and `products`, so they come last; they have no presets, because the assistant creates their rows.

Use these files only for a newly created, empty database. The shared development instance uses MySQL 8.4.5. From this directory, replay all CREATE files first, then all production preset INSERT files:

```sh
for file in create/*.sql; do mysql netzero < "$file"; done
for file in insert/*.sql; do mysql netzero < "$file"; done
```

`insert/05-products_survey_question.sql` contains the 28 current product assessment questions. `insert/00-communities.sql` holds the 9 Glocal communities with stable IDs 1–9 and the 5 communities Glocal's products reference without an entry (IDs 10–14, named from Glocal's product text); `image_retirements` (28), `community_images` (29), `product_glocal_listings` (30), `community_members` (31), `community_profiles` (32), `community_timeline_items` (33), `community_videos` (34) and `community_links` (35) have no presets. The nine course tables (`course_categories` (36) to `course_mini_contents` (44)) have no presets either: there is no development SQL fixture, because courses come from the import (`scripts/importGlocalCourses.js`), which development and production both run. At the user's request, `insert/01-users.sql` and `insert/03-products.sql` contain a 2026-09-28 production-derived snapshot of 44 users and 24 products. User IDs, product IDs, ownership, roles, and product fields are preserved. User emails and names are synthetic, passwords cannot authenticate, personal contact fields are null, and accounts are disabled. The one product with a legacy numbered gallery starts its next gallery number after the highest number seen on disk. The user also approved `insert/16-product_images.sql` as a 2026-10-01 production metadata snapshot: 26 rows (20 thumbnails, one cover, five gallery images), retaining IDs, roles, gallery numbers, relative paths, MIME types, sizes, modification times, versions, and timestamps. This is a static snapshot, not live synchronization. Edit the matching CREATE file for a future schema change and the matching INSERT file for a preset change. Historical SQL and the pending migration remain in place; these seed files do not migrate a live database.

Image binaries are ignored by Git and must be copied separately. The production snapshot's paths are relative to `/srv/netzero` in production and `netzero-server/files` in development; do not rewrite stored paths to include either root. All 32 production files were downloaded locally for this snapshot; six belong to deleted product IDs and have no image rows. The seeded product 8 gallery uses numbers 1–5 and keeps the next counter at 6. Copy the files with their modification times before verifying seeded API images on another machine. An empty `event_images` preset remains correct because production had no event photos.

## Development fixtures

Glocal's dummy catalog is development data (2026-12-16, from `glocal-project/src/lib/catalog/data/`):

| File | Content |
| --- | --- |
| `dev/insert/00-communities.sql` | Comment only: the 5 communities that were placeholders are canonical presets 10–14 |
| `dev/insert/01-users.sql` | Accounts 9101–9108, named after Glocal's member profiles but not linked to them (profile members are created by the one-time community import, not by this fixture); they cannot sign in |
| `dev/insert/02-events.sql` | Glocal's two event items as completed events 9001 (Business Matching, TOGA) and 9002 (Mega Fair, Index Creative Village) |
| `dev/insert/03-products.sql` | Glocal products 9003–9012 in `products.json` order, owned by the development admin (1001) |
| `dev/insert/04-product_images.sql` | Their images: the first existing image is the cover and the thumbnail. Copy each file from `glocal-project/public/images/products/` to the listed path under `netzero-server/files` |
| `dev/insert/06-community_members.sql` | Only 1003 as head of `hmong-nan-khun-sathan`; Glocal's 8 member profiles come from the one-time community import, not from a fixture |
| `dev/insert/05-event_images.sql` | Thumbnail and poster for events 9001 and 9002: each event's Glocal cover image, copied to the listed paths under `netzero-server/files` |
| `dev/insert/07-product_glocal_listings.sql` | Published Glocal listings for 9003–9012 |

Product and event images that Glocal's JSON references but that do not exist in `glocal-project/public` are left out. Member photos are not fixtures either: the one-time community import uploads them as `community_images` rows and links each to its member.

`dev/insert/` holds table-specific development INSERT files. The user and product files repeat the anonymized snapshot with `INSERT IGNORE`, and `04-product_images.sql` repeats the approved image snapshot with `INSERT IGNORE`, so the documented canonical-then-development replay does not duplicate IDs. They also add a separate disabled fixture owner (ID 1000), three active example accounts, and local product 1 with its own thumbnail. The development files can be replayed on their own after the CREATE files. After the canonical files, replay them in numeric order on an empty development database:

```sh
for file in dev/insert/*.sql; do mysql netzero < "$file"; done
```

The optional fixture adds local product 1 and event 1, a disabled placeholder owner, and three additional image rows to the 26 production snapshot rows. The current local tree has 37 files after combining the production download with preserved local images; files without a corresponding parent/image row are retained and are not seeded. The three additional PNG fixtures are in `netzero-server/files/` on this machine and are ignored by Git. Copy them to the same relative paths, preferably preserving modification times, before using this fixture elsewhere; otherwise the metadata will refer to missing files.

The development accounts use the same example password, `DevOnly123!`:

| Role | Email |
| --- | --- |
| Admin | `dev-admin@example.com` |
| User | `dev-user@example.com` |
| Community head | `dev-community-head@example.com` |

These accounts are only in `dev/insert/01-users.sql`; the stored passwords are bcrypt hashes. The fixture and anonymized snapshot contain no real account credentials or private user contact details. The local product 1 and event 1 remain development-only test content.

The workspace development MySQL stack runs the canonical CREATE and INSERT files, `dev/insert/01-users.sql` and `dev/insert/06-community_members.sql` when its volume is first initialized. The other `dev/insert/` files are optional operator fixtures. The deployment guide owns startup and development data maintenance. [NetZero development](../../../docs/server/DOCKER-AND-DEPLOYMENT-GUIDE.md#development), [database seeding plan](../../../docs/server/implementation-plans/database-seeding-plan.md).
