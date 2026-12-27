# Docker and deployment guide

This guide owns Docker, NetZero frontend configuration, deployment selection, publication, and operator checks. [The general architecture guide](../GENERAL_ARCHITECTURE.md) owns backend contracts and database boundaries. Commands run from the repository root.

## Environment layout

| Environment | Compose file | Root environment file | Services |
| --- | --- | --- | --- |
| Development | `docker-compose.dev.yml` | `.env.development` | Main API, chat API, NetZero client by default |
| Production | `docker-compose.prod.yml` | `.env.production` | Main API and chat API |

`netzero-client` consumes the root `REACT_APP_API_BASE_URL`; its service paths include `/api/v1`, so the base must exclude that suffix. Example development uses `http://localhost:3001`; production uses `https://engagement.chula.ac.th/netzero-api/`. Glocal frontend source, Compose, native commands, and deployment now belong to the separate `asemlll-platform` repository; use [the ASEM deployment guide](../../../../ASEM/asemlll-platform/docs/server/DOCKER-AND-DEPLOYMENT-GUIDE.md). NetZero still owns its authentication, check-in APIs, SurveyMonkey integration and database. Glocal's public `/glocal/` URL and the NetZero `/courses` bridge remain unchanged.

Copy `.env.development.example` or `.env.production.example` to its private matching file and fill in placeholders. API/provider/database credentials remain server inputs. Only explicit public build inputs reach the frontends. Client-local `.env` files are rejected by native build/start and deployment helpers; Compose supplies public inputs directly from its selected root file. Never place secrets in `REACT_APP_*` values.

## Development

Start the workspace MySQL service before launching NetZero. Both development API containers connect to `shared-dev-mysql:3306` with the `netzero_dev_app` account and its mounted password file. Native development uses `127.0.0.1:3307` and the `DB_PASSWORD_FILE` / `CHAT_DB_PASSWORD_FILE` settings in root `.env.development`. [Shared database startup](../../../docs/server/LOCAL-DEVELOPMENT-DATABASE.md).

```sh
cp .env.development.example .env.development # new checkout only
bash scripts/start.sh               # NetZero and existing backend
bash scripts/start.sh netzero       # NetZero and shared backend
bash scripts/start.sh none          # shared backend only
bash scripts/stop.sh
```

Development Compose and the wrapper start NetZero and its existing backend by default. The wrapper's `netzero` and `none` choices select explicit services. Retired `glocal`/`both` selections fail before calling Docker and direct operators to ASEM. Starting a selection does not stop existing clients. `scripts/stop.sh` stops this development stack without removing volumes; it no longer controls ASEM Glocal.

```sh
docker compose --env-file .env.development -f docker-compose.dev.yml up -d --build
docker compose --env-file .env.development -f docker-compose.dev.yml logs -f
```

Example default addresses are NetZero `http://localhost:3000`, main API `http://localhost:3001/api/v1`, and chat API `http://localhost:3004/api/v1`; private environment files can override them. ASEM Glocal's development example uses `http://localhost:3022/glocal/`. Keep its exact browser origin in NetZero `CORS_ORIGIN`; example origins retain legacy `3002` and add `localhost`/`127.0.0.1:3022`. NetZero's permissive development CORS can mask allowlist drift, so the focused CORS test exercises the restrictive branch. Source mounts, polling, and separate dependency volumes support live reload.

For native NetZero, install dependencies in its own folder, then use the root helper:

```sh
(cd netzero-client && npm ci)
bash scripts/client-command.sh development netzero start
bash scripts/client-command.sh production netzero build
```

The shared volume holds `netzero_dev` with the canonical CREATE/INSERT files and development users fixture loaded on first initialization. App rebuilds reuse its records. The previous `netzero-dev-mysql-data` volume is available for recovery. `scripts/reset-dev-database.sh` directs database maintenance to the workspace workflow. [Fixture details](../../netzero-server/sql/seed/README.md).

If the main API logs `PIPELINE_SCHEMA_NOT_READY` after updating an existing development stack, check whether `events.organizer_user_id` and the unique `user_events (user_id, event_id)` index are present in `netzero_dev`. Rebuilding the stack does not upgrade the existing volume. Back up the database and follow the [API pipeline schema prerequisites](#api-pipeline-rollout-prerequisites) for the missing changes. Restart the main API, then check `/health`, `/db-test`, and `/api/v1/events?limit=1` on its configured development port. An existing volume needs the two 2026-12-17 upgrades (see [Community profiles upgrades](#community-profiles-upgrades)) before the API starts. Outside production `IMAGE_METADATA_UPLOADS_ENABLED` defaults to true, so community image uploads work in development without any setting; to turn them off set `COMMUNITY_IMAGE_UPLOADS_ENABLED=false`.

## Production preparation

Frontend-only deployment requires `NODE_ENV=production`, repository/SSH/sudo settings, and NetZero's public API/chat/tree inputs. `REACT_APP_NETZERO_ASEM_LOGIN_ENABLED` defaults to `false`. Backend deployment requires the full production Compose settings, including `JWT_ISSUER`, `OPENAI_API_KEY` and `CHAT_VECTOR_STORE_ID`. An omitted backend does not require its configuration or invoke Docker.

```sh
docker compose --env-file .env.production -f docker-compose.prod.yml config --quiet # backend configuration
bash scripts/remote-deploy.sh --frontend netzero --backend skip --dry-run
```

Production Compose retains `netzero-deploy` and host MySQL. Production uploads use `UPLOAD_DIR=/srv/netzero`, with the host directory bound at the same absolute path inside the main API. Create and populate the host directory before starting the service: Compose refuses to create an absent source directory, preventing an accidental empty image mount. Development retains `UPLOAD_DIR=./files` under `netzero-server`. Production contains no frontend or database service. Ordinary deployment never seeds/resets a database. Keep image-metadata flags false until the existing backfill, audit, backup, and rollout requirements pass.

### Production image storage and indexing

For an existing installation using `netzero-server/files`, first verify private database and complete image-tree recovery copies on a separate filesystem or machine. Pause the main API for the final copy and metadata import. Copy the **contents** of the old upload directory to `/srv/netzero` while preserving relative paths, ownership, modification times, and all subdirectories; verify file checksums and the complete tree. Set the private root production environment to `UPLOAD_DIR=/srv/netzero` and use the matching production Compose mount. Development configuration is unchanged.

The canonical image tables and `products.next_gallery_image_number` must exist before importing. An older live database may need the reviewed additive gallery-counter column from the canonical products definition; never replay the full seed against production. Run the importer with the new production configuration:

```sh
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm -T --no-deps netzero-server node scripts/backfillImageMetadata.js
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm -T --no-deps netzero-server node scripts/backfillImageMetadata.js --audit
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --no-build --no-deps netzero-server
```

Import selects readable legacy files whose parent product/event still exists, preserves gallery numbers, and detects MIME type from bytes. An audit exits nonzero for missing references or unreferenced files; account for each finding before a metadata-only read cutover. Retain files belonging to removed parents for operator review. Do not run `--prune` as part of the storage move. Verify health, all indexed binary-image routes, galleries, list responses, and host/container checksums before retiring the old active directory. Keep the old tree and previous Compose/environment configuration in the private recovery snapshot until the rollout is accepted. A directory/index migration alone does not enable the read/upload switches.

### Community images and settings

Product, event, community and course images share one pipeline ([Images](../GENERAL_ARCHITECTURE.md#images)). These settings control it. Each is also in the environment examples and both Compose files.

| Setting | Default | Effect |
| --- | --- | --- |
| `IMAGE_RATE_LIMIT_MAX` | `2000` | Per-IP budget for image `GET`, `HEAD` and `OPTIONS` over the API window. Image reads no longer count against `RATE_LIMIT_MAX_REQUESTS`. The `cors` middleware answers `OPTIONS` preflights first, so most never reach it. |
| `CATALOG_RATE_LIMIT_MAX_REQUESTS` | `600` | Per-IP budget for the public Glocal catalog and community reads, and for the three course catalog routes. Raise it before the catalog grows past about 20 public courses; an exhausted budget answers 429 for every catalog route that shares it. |
| `GLOCAL_SESSION_RATE_LIMIT_MAX` | `600` | Per-account budget over the API window for every request that carries a verified Glocal-session access token (`client_id` `glocal-netzero-session`), on any path and method. Glocal's server makes these calls from one address with each person's own token, so they are counted by account instead of by address. A token that fails verification or belongs to another client keeps the per-address budgets. An exhausted budget answers 429 for that account only. |
| `COMMUNITY_IMAGE_UPLOADS_ENABLED` | falls back to `IMAGE_METADATA_UPLOADS_ENABLED`, which defaults to true outside production and false in production | Allows community image uploads (cover, gallery, timeline, video thumbnail, member photo). They work in development without a setting and stay off in production until this or the global flag is `true`. An explicit `false` turns them off even when the global flag is on. |
| `IMAGE_RETIREMENT_ENABLED` | `false` | Records replaced and deleted image files in `image_retirements` for delayed removal by `scripts/cleanupImages.js`. `PRODUCT_IMAGE_RETIREMENT_ENABLED` overrides it for products. Apply the upgrade first. |

Community files live under the upload root as `communities/<communityId>/<role>/<role>_<uuid>.<ext>`, and course files as `courses/<courseId>/<role>/<role>_<uuid>.<ext>` (roles `thumbnail`, `banner`, `video_thumbnail`). Course images need no setting: phase 1 has no upload route, so only the import writes them, and `/api/v1/courses/:courseId/images/:imageId` counts against `IMAGE_RATE_LIMIT_MAX`. Uploads wait in `staging/` under the same root. The store commits a file with a hard link, so the upload root, including `staging/`, must be one filesystem that supports hard links; a bind mount that spans filesystems, or a share that refuses links, makes every upload fail. Image rows, not the files, say which images exist. The backup script and `UPLOAD_DIR` already cover the whole root.

Request size: the API accepts image files up to `MAX_FILE_SIZE` (production `10485760`, 10 MB). On the engagement host, the shared nginx `location /netzero-api/` sets no `client_max_body_size`, so nginx's 1 MB default applies first. Larger uploads get nginx's 413, and the editor shows "This file is too large." (checked 2026-12-17). To allow full-size photos, the site owner raises `client_max_body_size` for that location to at least `MAX_FILE_SIZE`, runs `nginx -t` and reloads nginx gracefully.

### Community profiles upgrades

Apply these in order, on a restored copy first, then on production after a verified database backup. Both are idempotent and print row counts before and after.

1. [`2026-12-17-events-production-drift.sql`](../../netzero-server/sql/upgrades/2026-12-17-events-production-drift.sql) gives `events` and `products` what the API needs: the `completed` status, `DATETIME` event dates, timestamp defaults and `utf8mb4`. It changes no stored value: `created_at` and `updated_at` keep their type (no `DATETIME` to `TIMESTAMP` conversion), and `contact_phone` keeps its width. Its preflight prints the global and session time zones and the column types it found.
2. [`2026-12-17-community-profiles.sql`](../../netzero-server/sql/upgrades/2026-12-17-community-profiles.sql) creates the community image, profile, timeline, video and link tables, rebuilds `community_members` with an `id` key and without `photo_url`, and moves `product_image_retirements` into `image_retirements`. If any old retirement row was not copied it stops with a deliberate error naming a missing table (`upgrade_stopped_old_retirement_rows_not_copied`) and leaves the old table in place. Reconcile the rows and run it again. Do not apply the older `2026-11-17-product-image-retirements.sql` to a database that has `image_retirements`.

Cautions before the release:

- Apply both upgrades before the new API starts: its startup readiness check requires the new tables.
- `IMAGE_RETIREMENT_ENABLED` and `PRODUCT_IMAGE_RETIREMENT_ENABLED` must be off on the running API before the second upgrade. The old API writes to `product_image_retirements`, which the upgrade drops. Turn retirement on only after the new release is running.
- The API user must be able to create `/srv/netzero/staging` and `/srv/netzero/communities`. Check the owner and mode of `/srv/netzero` against the container user first.
- `/srv/netzero` must be one filesystem that supports hard links (see above).
- Keep community uploads off in production until the import below is checked.

### Importing Glocal's community content

The one-time import loads Glocal's nine communities (profile text, cover and gallery, people and photos, timeline, videos and links) and, optionally, a cover for mapped products. It uses the normal services and the shared file store, so every file is validated, re-encoded and indexed like an upload. It reads Glocal revision `55f7d39`; later revisions remove these files.

1. **Export and verify the source on your machine.** From a Glocal clone, export only what the import reads, then compare it with that revision's manifest. The manifest (`tests/deployment/fixtures/glocal-source-manifest.json`) lists each image's `path`, `sha256` and `bytes`; it does not list the data JSON files, which are compared with the revision's own blobs.

   ```sh
   cd <glocal-clone>
   WORK=$(mktemp -d); SRC="$WORK/glocal-import-55f7d39"; mkdir "$SRC"
   git archive 55f7d39 src/lib/catalog/data public/images/communities public/images/products | tar -x -C "$SRC"
   git show 55f7d39:tests/deployment/fixtures/glocal-source-manifest.json > "$WORK/manifest.json"
   cat > "$WORK/verify.cjs" <<'EOF'
   const fs = require('fs');
   const crypto = require('crypto');
   const [src, manifestPath] = process.argv.slice(2);
   const { files } = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
   let checked = 0;
   let bad = 0;
   for (const file of files) {
     if (!/^public\/images\/(communities|products)\//.test(file.path)) continue;
     checked += 1;
     let data = null;
     try { data = fs.readFileSync(`${src}/${file.path}`); } catch { /* missing */ }
     const hash = data && crypto.createHash('sha256').update(data).digest('hex');
     if (!data || data.length !== file.bytes || hash !== file.sha256) {
       console.log(`PROBLEM ${file.path}`);
       bad += 1;
     }
   }
   console.log(`${checked} images checked, ${bad} problems`);
   process.exit(bad ? 1 : 0);
   EOF
   node "$WORK/verify.cjs" "$SRC" "$WORK/manifest.json"   # expect: 160 images checked, 0 problems
   for f in $(git ls-tree -r --name-only 55f7d39 src/lib/catalog/data); do
     [ "$(shasum -a 256 < "$SRC/$f")" = "$(git show 55f7d39:$f | shasum -a 256)" ] || echo "MISMATCH $f"
   done                                                    # expect: no output
   (cd "$SRC" && find . -type f | sort | xargs shasum -a 256) > "$WORK/SHA256SUMS"
   ```

   The manifest's `baseline_missing_catalog_image_references` lists references to files that never existed; the import reports those as missing.
2. **Copy it to the host and check it again.** Use a new folder under the admin account's home, not `/srv` (root-owned) and not the upload root. Stream the files with `tar` over SSH, because `scp` to the engagement host fails with "Connection closed". Run these from bash, not zsh, when a pipe is combined with a redirect. The plain `mkdir` fails if the folder already exists, so the files never merge into a stale copy: move the old folder aside first. Then check every file against `SHA256SUMS`:

   ```sh
   tar -C "$SRC" -cf - . | ssh <host> 'mkdir ~/glocal-import-55f7d39 && tar -xf - -C ~/glocal-import-55f7d39'
   ssh <host> 'cat > ~/glocal-import-55f7d39.SHA256SUMS' < "$WORK/SHA256SUMS"
   ssh <host> 'cd ~/glocal-import-55f7d39 && sha256sum -c ../glocal-import-55f7d39.SHA256SUMS | grep -v ": OK$"; echo "done"'   # expect only: done
   ```
3. **Back up.** Take and verify the database and image recovery copies ([On-premises backups](#on-premises-backups)). Note the upload root's current contents (file count and a checksum list) so the result can be compared.
4. **Dry run.** In a one-off container, with community uploads on for that process only:

   ```sh
   docker compose --env-file .env.production -f docker-compose.prod.yml run --rm -T --no-deps \
     -v "$HOME/glocal-import-55f7d39":/glocal-import:ro \
     -e COMMUNITY_IMAGE_UPLOADS_ENABLED=true \
     netzero-server node scripts/importGlocalCommunities.js --glocal /glocal-import --actor <adminId> --dry-run
   ```

   `<adminId>` is the active admin account recorded as the actor. The report lists counts and any missing or invalid source files. A dry run writes no rows and no image files. Like a real run, it first checks that the container's user can create a file in `/srv/netzero/staging` and hard-link it into `/srv/netzero/communities` (it creates both folders if they are missing and removes its probe files), and stops with the reason (for example `EACCES` or `EXDEV`) if it cannot.
5. **Import.** Run the same command without `--dry-run`. The live API keeps community uploads off until the result is checked, because the switch is set only on this container. The script fails at once with a message if the switch is off. It publishes each community that ends with a tagline, a story and a cover; the others stay drafts and the report lists them with the missing part.
6. **Check, then enable.** Check the communities, galleries, member photos and image URLs through the public catalog and the editor, and compare file counts with step 3. Then set `COMMUNITY_IMAGE_UPLOADS_ENABLED=true` for the API and redeploy it.

How the import behaves:

- Without `--replace` it only inserts rows and creates new files. It never deletes a row or file, and the only existing row it changes is a page's profile row when it publishes a page that is not yet published and has a tagline, a story and a cover. A community that already has a profile keeps its profile text; the run still adds what is missing there: a cover if it has none, the gallery if it is empty, people whose display name matches nobody, timeline items, videos and links that are not there yet, and publishing as above. The report lists such communities as already having a profile.
- `--replace` updates existing profile rows and matched member rows (it fills text and fields a previous run or an editor left). It never deletes a row and never replaces an existing image, but because it updates rows it is for development only. Never use it in production, where the rule is to insert rows and never change existing ones.
- Running it twice changes nothing the second time.
- `--product-map prod-001=12,prod-002=13,…` maps Glocal product ids to NetZero product ids and adds only a cover to each mapped product that has no image rows. Mapped products need the product switch as well: add `-e PRODUCT_IMAGE_METADATA_UPLOADS_ENABLED=true` to the one-off command. No product row is updated.
- A missing or invalid source file is reported and not imported; the rest of that community still imports. A failed product import makes the exit code 1.
- A run that stops partway (the report lists the community as `FAILED` and the exit code is 1) leaves a partly filled community. Recover by fixing the cause and running the same command again, without `--replace`: it completes that community and adds nothing twice. Do this before editors start working on the imported pages, because a later run would add back a timeline item, video, link, gallery or person that an editor removed or renamed. A re-run cannot add the rest of a gallery that already has some images, or an image for a person, timeline item or video created before the failure: compare with the dry run's counts and add those in the community editor. Never use `--replace` in production, and do not delete rows from the database.

### Course tables and the Glocal course import

Courses add nine tables, `course_categories` to `course_mini_contents` (seeds `36` to `44`), and no setting on either side. The API serves them through three public catalog reads under `/api/v1/glocal/` (`course-categories`, `courses`, `courses/:courseId`) and one image route, `/api/v1/courses/:courseId/images/:imageId`.

**Upgrade and readiness.** [`2026-12-17-courses.sql`](../../netzero-server/sql/upgrades/2026-12-17-courses.sql) only creates the nine tables; it changes and drops nothing. The API's startup readiness check (`src/config/pipelineReadiness.js`) probes each of them, so apply the upgrade before starting the release that contains it, on a restored copy first and on production after a verified backup. The previous API release stays healthy on the upgraded database, because it does not read these tables. A release started without the tables stops with `PIPELINE_SCHEMA_NOT_READY`. The three catalog routes answer an empty list until the import has run. Course images are served only while their course is public: published, in a published category, and with no community or an active one. Archiving a community hides its courses and their images at once.

**The import.** `scripts/importGlocalCourses.js` loads Glocal's bundled courses once: the categories in `scripts/data/glocal-course-categories.json`, then each course with its details, languages, images and curriculum or mini content. It is insert-only: it never issues an `UPDATE` or `DELETE`, never changes or removes an existing row or file, creates files exclusively, and has no `--replace`. Development and production use the same run, so the development import rehearses production.

1. **Export and verify the source.** As in step 1 of [the community import](#importing-glocals-community-content), from a Glocal clone at revision `4e97eca` (`<rev>` below), the last revision that still has `courses.json`; later revisions remove it. Export only what the import reads with `git archive 4e97eca src/lib/catalog/data public/images/courses public/images/branding/asem-lifelong-learning.png`. Run the same verification script, but change its path filter from `communities|products` to `courses|branding`, and compare each image with that revision's `tests/deployment/fixtures/glocal-source-manifest.json`: expect 3 images (two under `public/images/courses/` and the branding image). That manifest lists `courses.json` at its old path `src/data/courses.json`, while the file sits at `src/lib/catalog/data/courses.json` in the export, so compare it with the revision's own blob (`git show 4e97eca:src/lib/catalog/data/courses.json`) as there. Keep a `SHA256SUMS` file.
2. **Copy it to the host and check it.** As in step 2 there, into `~/glocal-import-<rev>`, checked against `SHA256SUMS`.
3. **Back up.** Take and verify the database and image copies ([On-premises backups](#on-premises-backups)), and note the upload root's file list and checksums so the result can be compared.
4. **Put the source in the API container.** The import runs inside the running API container, so it has the API user, the settings and the upload mount. Stream the verified folder into `/tmp` there (never under the upload root, and the folder must not exist yet), and check it again:

   ```sh
   cd ~/glocal-import-<rev> && tar -cf - . | docker compose --env-file .env.production -f docker-compose.prod.yml exec -T netzero-server \
     sh -c 'mkdir /tmp/glocal-import-<rev> && tar -xf - -C /tmp/glocal-import-<rev>'
   ```
5. **Dry run.**

   ```sh
   docker compose --env-file .env.production -f docker-compose.prod.yml exec -T netzero-server \
     node scripts/importGlocalCourses.js --glocal /tmp/glocal-import-<rev> \
     --categories scripts/data/glocal-course-categories.json --actor <adminId> --dry-run
   ```

   `<adminId>` is the active admin account recorded as the actor. The dry run makes every check of the real run and writes no row and no image file. It stops before anything else if the readiness probes fail, if the actor is not an admin account, or if the container's user cannot create a file in `/srv/netzero/staging` and hard-link it into `/srv/netzero/courses` (it may create those two empty folders and removes its probe files). The report prints the SHA-256 of every source file (match them with `SHA256SUMS`), the planned categories, courses, rows per table and files, the courses it refuses (for example a text that does not fit its column, a missing price or title, an invalid curriculum, or a course missing from the category file), and the values it skips by course and field (placeholder ratings and counts, instructor photos and stats, placeholder lesson links, a missing or invalid image, and any URL that fails the URL rule). On a first run it must report 0 existing categories and courses; if it does not, stop and ask.
6. **Import.** Run the same command without `--dry-run`. Each course goes in whole, in one transaction, already published, or not at all. A refused or failed course makes the exit code 1; the others still import.
7. **Re-run.** Run it again: it must insert nothing and report every category and course as existing.
8. **Check.** Compare the old file list with the new one: only new files under `courses/`, none of the old files changed, `staging/` empty, and only the nine course tables grown. Request the three catalog routes, every image URL (expect 200 `image/*` with `?v=`), and an unknown or hidden course (expect 404). Remove `/tmp/glocal-import-<rev>` from the container when done, or let the next redeploy drop it.

How the import behaves:

- A category that exists (by slug) and a course that exists (by public ID) are reported and kept exactly as they are. A run that stopped partway left only whole courses, so running the same command again inserts the missing ones and nothing twice.
- When it removes files it created, it does so only after a certain rollback. When a commit's outcome is unknown (for example the connection dropped during the commit) it keeps every file, prints `NEEDS RECONCILIATION` with the course and the kept files, exits 1 and attempts no further course. Check whether the course row exists before running it again. If the row exists the files are in use; if it does not, report the kept files to the maintainers and do not delete them yourself.
- If the import process is killed (for example by a container stop or `kill -9`) after a file was committed but before the transaction's `COMMIT`, the rolled-back course has no row, yet its committed files may remain under `courses/<rolled-back id>/...` and staged copies may remain in `staging/`. Report both to the maintainers and never delete them: production is insert-only.
- `FAILED ... (another run inserted it first; run again)` means two runs met; run it again and it reports the course as existing.
- Never run it against production with edited source files or a category file that differs from the reviewed one, and never delete rows or files to "retry".

## Remote deployment

`bash scripts/remote-deploy.sh` opens the menu. Option 1 asks independently for frontend (NetZero or none) and backend (deploy, skip). Option 2 updates the backend only. Options 3–7 start, stop, restart, follow logs, or show API status. The same choices are available noninteractively:

```sh
bash scripts/remote-deploy.sh --frontend netzero --backend skip
bash scripts/remote-deploy.sh --frontend netzero --backend deploy
bash scripts/remote-deploy.sh --frontend none --backend deploy
bash scripts/remote-deploy.sh --action status
```

Every valid frontend/backend combination works; `none` + `skip` is rejected. `--dry-run` prints selections without reading credentials, connecting, or modifying anything. `--skip-vpn` uses an already available network route. `--env-file PATH` selects a private production root file, including for the VPN helper.

The shared pipeline connects once over SSH, refreshes one NetZero repository, and installs one filtered root `.env.production`. The default checkout is `/www/netzero-deploy`; `DEPLOY_PATH` can override it. Existing checkouts fetch `main` from `REPO_URL` and reset to that revision. Keep remote-only changes outside the checkout. Uploaded images persist in `/srv/netzero`, outside the checkout; deployment does not recursively change their ownership. Git credentials use a temporary askpass helper rather than a token-bearing remote URL.

| Target | Source | Default publication destination |
| --- | --- | --- |
| NetZero | `netzero-client` | `/www/wwwroot/engagement.chula.ac.th/netzero` |
| Backend | Existing server folders | Existing main/chat production Compose services |

All selected frontends install and build successfully before any service update or publication. Backend selection builds and starts only the main/chat services and checks their local health URLs. Selected frontend builds then stage beside the web root, make the staged public files readable despite the SSH wrapper's private umask, move existing builds to `.netzero-releases/<release>/`, and publish. Private environment files remain mode 600. Unselected frontend directories and backend services are untouched. The host must provide `flock`; a checkout-specific lock prevents concurrent deployments.

`WEB_ROOT` overrides the static root and `PUBLIC_SITE_URL` overrides the public host. The selected `/netzero/` URL is fetched with a release query and its HTML compared with the built index. A failed publication or URL/content check exits unsuccessfully and restores the previous selected frontends. Failed backend rollout does not automatically restore API images or data; inspect backend health/logs before retrying. Frontend build failures leave running APIs unchanged. Retained previous builds are never automatically pruned.

For a manual frontend rollback, use the path printed by deployment, take the failed current target aside, move that release's previous target back to `WEB_ROOT/<target>`, then check its public URL. Keep the other frontend directory intact. For API management, the script uses the existing remote root configuration and does not replace it with the upload.

The upload excludes local VPN and local sudo keys; remote sudo and repository/application settings remain private in a mode-600 file. The script retains the existing password SSH and host-key policy. Old Glocal scripts and sanitized examples are inert references under `archive/glocal-deployment/`; NetZero releases use this shared entry point. Glocal releases must use ASEM `deploy/deploy.sh`; NetZero rejects old Glocal/both selections and never publishes or rolls back `/glocal/`. Keep the previous static Glocal directory and retained static releases for the first ASEM nginx-container cutover; do not prune them in NetZero deployment.

The NetZero frontend build runs with `INLINE_RUNTIME_CHUNK=false`, and the publish step runs `tests/architecture/checkNoInlineScripts.cjs` on each staged `index.html`; a page with an inline script is never published. The LINE LIFF pages at `/netzero/liff/` need the host nginx candidates [netzero-liff-http.conf](../../deploy/nginx/netzero-liff-http.conf) (http context: query-free log format, static-file cache map) and [netzero-liff-location.conf](../../deploy/nginx/netzero-liff-location.conf) (the strict content security policy and repeated security headers). They are not active; the operator reviews the web root and log paths and installs them in Task 25.

## Jenkins production job

Open [Jenkins](https://engagement.chula.ac.th/jenkins/) and select `netzero-prod`. The default `check` action checks the live site and containers. `deploy-frontend` builds from published `main` in a disposable checkout, then uses the existing staged publication, previous-build backup and verification for `/netzero/`. `deploy-backend` and `deploy-all` use the existing production checkout and refuse local changes while holding the deployment lock.

The [manual production pipeline](../../deploy/Jenkinsfile.production) calls the [NetZero host runner](../../scripts/jenkins-on-host.sh). See the [controller installation record](../../../asemlll-platform/docs/server/architecture-logs/code-changes/2026-11-12-jenkins-pipelines.md) for installation and verification.

## Continuous integration

GitHub pushes to `main` trigger [`netzero-main`](https://engagement.chula.ac.th/jenkins-ci/job/netzero-main/) on the separate CI controller. Jenkins loads the [Jenkinsfile](../../Jenkinsfile) from the pushed commit and runs the [build and test script](../../scripts/jenkins-ci.sh). CI uses isolated build settings. Start production releases from the manual job above.

The CI script checks both API source trees with the same formatter and syntax-based dependency checks. It compares Express route declarations with the reviewed inventory. When an API changes, review inventory and legacy exceptions alongside the code. Run `npm ci --prefix tests/architecture` before the local checks.

```bash
node --test tests/architecture/*.test.cjs
node tests/architecture/checkApiConventions.cjs
node tests/architecture/checkApiConventions.cjs --routes
```

### API pipeline rollout prerequisites

Apply the reviewed [event organizer schema](../../netzero-server/sql/upgrades/2026-11-17-event-management.sql) and [membership uniqueness upgrade](../../netzero-server/sql/upgrades/2026-11-17-event-membership-unique.sql) before starting the candidate on an existing database. Reconcile duplicate memberships from the upgrade's preflight query. Assign historic organizers using verified records. Events with a pending organizer assignment are managed by admins. The main API checks the organizer column and the unique membership index before it starts.

Set `NETZERO_PUBLIC_API_BASE_URL` to the externally routed main API mount. A fully versioned base is also supported. Production requires HTTPS and can use the configured `NETZERO_AUTH_EXTERNAL_BASE_URL` for compatibility. Configure the actual external proxy host and mount in staging. Confirm that the last trusted proxy overwrites forwarded headers and that both production API ports are accessed through the intended proxy.

Apply the [community profiles upgrade](#community-profiles-upgrades) before starting the candidate. Its last section creates `image_retirements` and moves the rows of `product_image_retirements` into it. `IMAGE_RETIREMENT_ENABLED` turns retirement on for products and communities; `PRODUCT_IMAGE_RETIREMENT_ENABLED` overrides it for products when set. The Products read and upload flags inherit the existing global image flags and can be configured independently. Use `PRODUCT_UPLOAD_MAX_BYTES` to set the aggregate multipart budget. Tune `PRODUCT_MAX_OFFSET` after the existing client pagination traffic fits the tested window.

Run `node scripts/cleanupImages.js` from the main API app to report due work. Use `--apply` when the release enables retirement cleanup; `--limit=N` bounds a batch. The worker checks current references in `product_images` or `community_images` before unlinking tracked generated files. Use the image backfill command's `--audit` to inventory orphans from an unconfirmed commit. Reconcile those files against current metadata with uploads paused before any manual removal. The script replaces `cleanupProductImages.js`; update any cron entry or runbook that names the old file.

Apply the [Chat survey receipt upgrade](../../netzero-server/sql/upgrades/2026-11-17-chat-survey-operation-receipts.sql) before enabling `CHAT_SURVEY_IDEMPOTENCY_ENABLED`. Authenticated callers may then repeat an identical submission using the same `Idempotency-Key`. Run `node scripts/reviewStaleSurveys.js` in the Chat app to report stale evaluations. With `--apply` it marks a bounded batch for review. This recovery transition preserves the submitted answers and the receipt.

Use the [API pipeline verification record](architecture-logs/code-changes/2026-11-17-api-pipeline-implementation.md) for isolated test results and the outstanding staging gates. Public `/health` is a process liveness check. `/db-test` returns redacted database reachability, and the main API's startup check supplies schema readiness.

## On-premises backups

For regular on-premises backups, configure `NETZERO_BACKUP_DIR` in `.env.production` to an existing mounted disk or NAS on a separate filesystem from `/srv/netzero`. [`scripts/backup-onprem.sh`](../../scripts/backup-onprem.sh) resolves the image source from `UPLOAD_DIR` and refuses a same-filesystem destination by default. Before a production image or schema cutover, verify database and image recovery copies on that filesystem or a separate machine; a same-disk snapshot alone is insufficient. On the on-premises host, provide `mysqldump`, `mysql`, `tar`, `openssl`, and Docker; `NETZERO_BACKUP_DB_HOST` and `NETZERO_BACKUP_DB_PORT` can override the host-side connection target.

```sh
bash scripts/backup-onprem.sh backup
bash scripts/backup-onprem.sh verify
```

A completed backup contains `database.sql`, `files.tar.gz`, `files-layout.txt`, and `SHA256SUMS`. The image archive is relative to the configured upload root; verification also accepts older archives containing a `files/` directory. Verification checks the archive and checksum, extracts files, and restores the SQL into a disposable MySQL container. It does not write to the live database or image directory. [`scripts/install-backup-cron.sh`](../../scripts/install-backup-cron.sh) first runs one backup and restore check, then installs a daily 02:00 backup and monthly 04:00 restore check in the current user's crontab. Review `netzero-backup.log` and available disk space; the scripts do not prune old backups.

The architecture handoff still records the production backup destination and some production migration steps as pending. A script existing in the repository does not establish that a backup has been configured or verified on the server.

## Checks and troubleshooting

- Validate Compose input with `docker compose --env-file .env.production -f docker-compose.prod.yml config --quiet` or its development equivalent before starting containers.
- Inspect containers with `docker compose --env-file .env.production -f docker-compose.prod.yml ps` and logs with the same prefix followed by `logs --tail=100`. The remote menu provides the same status and logs operations.
- If a changed production API does not appear, select backend deployment, which passes `up -d --build`. `restart` alone uses the existing image.
- If a changed production React URL or asset base does not appear, select the affected frontend. React embeds `REACT_APP_*` values at build time; Backend-only deployment does not rebuild either frontend.
- If a development dependency change is absent after rebuilding, inspect the service's persistent `node_modules` volume. Rebuilding an image does not replace an existing named dependency volume.
- For database reset, seed replay, and live schema migration status, use the [database seeding plan](implementation-plans/database-seeding-plan.md) and [architecture handoff](architecture-logs/CURRENT.md).

Check both Compose files, the environment examples, and the scripts in `scripts/` when updating this guide. This guide is the active operator reference.

## Local sessions and optional ASEM sign-in

The `LOCAL_REFRESH_ENABLED` flag needs the local session and refresh schema, plus separate access and refresh key files. Chat receives the access verification file only. The [auth upgrade candidates](../../netzero-server/sql/upgrades/) are explicit operator steps.

For a rollout from the legacy auth release, prepare protected key files, verify a recovery copy, apply the local-auth upgrade with issuance disabled and check the resulting schema before activating `LOCAL_REFRESH_ENABLED=true`. Coordinate the main API, chat API and frontend because they share the new access-token contract. Existing users keep their accounts and passwords and sign in again to establish a session under the new profile. With `LOCAL_REFRESH_ENABLED=false`, the new API declines local login and registration.

Enable `GLOCAL_LOCAL_AUTH_ENABLED` after the common handoff storage and confidential client registration pass readiness. This serves hosted NetZero login and registration during ASEM outages. `ASEM_SSO_ENABLED` separately enables the provider adapter and its attempt and breaker tables. Put the provider proof and verifier key in the protected files from the owner environment example. Enable the standalone ASEM sign-in button only in a compatible client build after the exact destination is registered.

The [auth proxy candidate](../../deploy/nginx/netzero-auth-locations.conf) keeps auth responses out of public caches and query-bearing logs. Review the upstream, port and mount before public activation. Production Compose publishes the main backend on loopback by default. Verified confidential backchannels and Glocal-bound resource requests use the application's auth checks and shared admission rather than a single public-IP budget for every user behind the service.

## LINE product assistant

The LINE bot, its read-only AI and the LIFF order pages ship in the main API and the NetZero client ([design](implementation-plans/2026-12-17-line-and-web-product-assistant-design.md), [plan](implementation-plans/2026-12-18-line-assistant-phase1-implementation.md)). The feature is off until `LINE_ASSISTANT_ENABLED=true`. A wrong setting, a missing secret file or missing tables turn off only this feature: the API logs one `LINE assistant disabled` line naming the code and the setting (never its value or path) and keeps serving everything else. The OpenAI library is loaded only when the feature is on.

**Order.** Back up the database, apply [`2026-12-18-line-assistant.sql`](../../netzero-server/sql/upgrades/2026-12-18-line-assistant.sql) (six tables and the `liff-link` value of `handoff_attempts.return_target`; safe to apply twice), deploy with the switch off, then write the secret files, set the values below and run backend deployment. The API before this release stays healthy on the upgraded database. This API version also needs [`2026-12-18-product-single-source-a.sql`](../../netzero-server/sql/upgrades/2026-12-18-product-single-source-a.sql) applied first, or it stops at startup with `PIPELINE_SCHEMA_NOT_READY`; follow the [product single-source release order](implementation-plans/2026-12-18-product-single-source-design.md#8-release-one-cutover). The feature needs `LOCAL_REFRESH_ENABLED=true`.

**Buyer contact upgrade.** Before starting an API that includes LINE buyer contact details, back up the database and apply [`2026-12-27-line-buyer-contact.sql`](../../netzero-server/sql/upgrades/2026-12-27-line-buyer-contact.sql), after the 2026-12-18 file. It adds two nullable columns to `line_account_links` and one to `line_link_changes`, and is safe to apply twice. The API needs them even with `LINE_ASSISTANT_ENABLED=false` and otherwise stops with `PIPELINE_SCHEMA_NOT_READY`. The previous API runs with the columns present.

**Settings** (`.env.production`, passed by both Compose files):

| Setting | Default | Meaning |
| --- | --- | --- |
| `LINE_ASSISTANT_ENABLED` | `false` | Turns the webhook, LINE sign-in routes, LIFF API and cleanup on. |
| `LINE_LIFF_ID` | none | The LIFF app id from the LINE Login channel. Also built into the client as `REACT_APP_LINE_LIFF_ID`, so a change needs a frontend build. |
| `NETZERO_LIFF_APP_URL` | none | The client's `PUBLIC_URL` path plus `/liff/`, with the trailing slash, for example `https://engagement.chula.ac.th/netzero/liff/`. It is the LIFF endpoint URL and the ASEM connect return address; register it in both places exactly. |
| `ASSISTANT_MODEL` | none | The OpenAI model name. |
| `ASSISTANT_DAILY_LIMIT` | `2000` | AI turns per day across all users. |
| `ASSISTANT_MAX_ACTIVE` | `8` | AI turns running at once. |
| `LINE_REPLY_DEADLINE_MS` | `25000` | Time to answer before the reply token is given up. |
| `LINE_RATE_LIMIT_WINDOW_MS` | `900000` | Window for the next two limits. |
| `LINE_AUTH_RATE_LIMIT_MAX_REQUESTS` | `60` | LINE sign-in calls per IP per window. |
| `LINE_TICKET_RATE_LIMIT_MAX_REQUESTS` | `120` | Order-form checks per IP per window. |
| `LINE_WEBHOOK_RATE_LIMIT_WINDOW_MS` | `60000` | Window for the webhook limit. |
| `LINE_WEBHOOK_RATE_LIMIT_MAX_REQUESTS` | `1200` | Webhook calls per window. |

**Secret files.** Put five files in `NETZERO_AUTH_KEYS_DIR` (mounted read-only at `/run/secrets`), mode `600`, one value each, and point the `*_FILE` settings at them. Values never go in the env file.

| Setting | File in the example | Content |
| --- | --- | --- |
| `LINE_CHANNEL_SECRET_FILE` | `line-channel-secret` | Messaging API channel secret (32 hex characters). |
| `LINE_CHANNEL_ACCESS_TOKEN_FILE` | `line-channel-access-token` | Messaging API long-lived channel access token. |
| `LINE_LOGIN_CHANNEL_ID_FILE` | `line-login-channel-id` | LINE Login channel id (digits), the audience of LIFF ID tokens. |
| `OPENAI_API_KEY_FILE` | `openai-api-key` | OpenAI key (`sk-…`). Separate from the chat server's `OPENAI_API_KEY`. |
| `LINE_LOG_HASH_KEY_FILE` | `line-log-hash-key` | At least 32 random bytes, base64url (43+ characters), for hashing LINE ids in logs. |

The API pins its OpenAI client to `api.openai.com` and turns its logging off. Do not set `DEBUG=openai-agents*` or `OPENAI_CUSTOM_HEADERS` in the API's environment.

**LINE console.** Messaging API channel: webhook URL `https://<site>/netzero-api/api/v1/line/webhook`, "Use webhook" on, auto-reply and greeting messages off; Verify should answer 200. LINE Login channel: one LIFF app with endpoint `NETZERO_LIFF_APP_URL`, scopes `openid`, `profile` and `chat_message.write`. Both channels under one provider.

**Rich menu.** Once per menu: `node scripts/setupLineRichMenu.js /absolute/path/to/line-channel-access-token <menu.png>` from `netzero-server` (2500×1686, at most 1 MB). The current image is `scripts/assets/line-rich-menu-th.png`. It prints only ids.

**LIFF pages and the proxy.** See [Remote deployment](#remote-deployment): the `/netzero/liff/` location needs the strict content security policy from the host nginx candidates. Check it with `curl -sI https://<site>/netzero/liff/` before turning the feature on.

**Cleanup.** While the feature is on, the API deletes old LINE rows every minute in small batches: webhook events and bot messages after 1 day, assistant conversations after 7 days, order tickets 1 day after they expire, link changes after 30 days.
