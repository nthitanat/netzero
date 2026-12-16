# NetZero Products API local retest

**Date** 2026-11-18 Asia/Bangkok

**Scope** Local verification of the current working-tree API candidate against the November 15 results. All runtime probes used loopback. [November 15 comparison record](2026-11-15-products-api-concurrency-review.md).

The candidate passed 824 of 824 timed reads in the historical workload and 34 of 34 tests in the same four focused suites. The controlled update/delete and thumbnail races passed. An unrelated read completed while a product row remained locked. The new admission limits returned `503` for six of 12 locked-row updates and six of eight simultaneous gallery uploads. The Marketplace still makes redundant requests, and the SQL work for deep offsets and substring misses remains.

## Fixture and method

- Ran the full main API entry point with Node 24.4.0 on macOS arm64 and a disposable Docker MySQL 8.4.5 database. The local processes used production-mode API settings, a 2,000-request IP budget, fake authentication material, temporary uploads and both image metadata flags enabled. Retirement was enabled for the candidate. The configured public URL used a synthetic HTTPS origin with the `/netzero-api` mount. The mount probe replayed returned URL paths through a loopback path-rewriting proxy. It covered routing and headers at the API boundary.
- The running development catalog on port 3021 was empty. The timed fixture used the historical seed distribution and strings for 5,000 products, ten fake sellers, 19 categories and 3,000 `market` products. Product 5000 had an indexed JPEG thumbnail and gallery image. Both the candidate and a read-only control from `6567d0d` used the same seeded database, Node runtime and installed dependencies. The control shares the candidate's newer Multer package. It was used for GETs only.
- Reconstructed the historical Python `http.client` workload with one persistent connection per worker, a simultaneous-start barrier per wave and a 3.5-second idle cutoff. Timing covers sending the request through reading and validating the body. Catalog waves at 1, 8, 16, 32 and 64 clients used the November 15 sample counts and pauses. The mixed workload covered catalog, detail, gallery metadata, Thai search, five recommendations, type-filtered catalog and image ranges. The roughly 30-second paced workload covered catalog, detail, gallery metadata and Thai search in groups of four. The first paired run used a separate Node HTTP client for functional probes and timed the two versions in the opposite order.
- The candidate is based on `6567d0d54747f9bc1b29049fa1ffcf16d0414f75`. The main API source, canonical CREATE SQL and npm manifests had a SHA-256 content manifest of `757a35dbd50d3e25b187f0ff6dea9c49c7c126791028fd6448750a89414a003d`. The manifest hashes sorted lines of repository-relative UTF-8 path, NUL, hex file SHA-256 and LF for tracked and nonignored untracked files under `netzero-server/src`, `netzero-server/sql/seed/create`, plus `server.js`, `package.json` and `package-lock.json` in the main API.

## Timed read comparison

All latency values are client p50 / p95 in milliseconds. Both November 18 versions returned 812 HTTP 200 JSON responses and 12 HTTP 206 JPEG range responses in 824 attempts.

| Workload | Simultaneous | Valid / sent per version | Nov 15 local | Nov 18 baseline replay | Nov 18 candidate |
| --- | ---: | ---: | ---: | ---: | ---: |
| Catalog, 20 products | 1 | 40 / 40 | 1.29 / 2.92 | 1.59 / 3.35 | 1.32 / 2.08 |
| Catalog, 20 products | 8 | 80 / 80 | 5.57 / 8.02 | 5.19 / 6.89 | 5.71 / 7.81 |
| Catalog, 20 products | 16 | 96 / 96 | 10.84 / 14.72 | 9.91 / 15.57 | 11.87 / 195.97 |
| Catalog, 20 products | 32 | 160 / 160 | 16.52 / 25.68 | 13.63 / 18.43 | 11.03 / 23.06 |
| Catalog, 20 products | 64 | 256 / 256 | 25.83 / 37.22 | 30.78 / 70.48 | 27.88 / 43.80 |
| Mixed | 16 | 96 / 96 | 11.79 / 16.82 | 18.76 / 25.29 | 11.43 / 25.51 |
| Paced | 4 | 96 / 96 | 12.16 / 21.60 | 12.37 / 19.28 | 7.67 / 17.43 |

The candidate's 16-client catalog p95 includes a burst in which 16 requests took at least 100 ms inside the API's own request timer. The client maximum was 200.98 ms and the server maximum was 188 ms. The cause is undetermined. Three additional catalog-only matrices per version, starting the two versions in alternating order, passed 1,896 of 1,896 reads per version. The spike did not recur. At 16 clients, the highest candidate latency across all three repeats was 27.67 ms. The repeated p95 results varied by concurrency.

| Catalog concurrency | Baseline median p95 (range), ms | Candidate median p95 (range), ms |
| ---: | ---: | ---: |
| 1 | 1.47 (1.42–2.11) | 1.64 (1.53–1.85) |
| 8 | 7.16 (6.83–9.15) | 7.53 (6.99–13.60) |
| 16 | 16.23 (15.95–19.91) | 14.01 (10.99–26.22) |
| 32 | 29.06 (25.22–30.26) | 25.65 (22.06–26.63) |
| 64 | 40.71 (36.10–41.35) | 41.85 (36.98–42.45) |

The Node HTTP client run also passed 824 of 824 reads per version. It measured baseline and candidate p95s of 10.80 and 11.74 ms at 16 clients, and 31.45 and 23.24 ms at 64. That run used different pauses, mixed request composition and connection handling.

## Behavior differences

| Finding | November 15 | November 18 local retest |
| --- | --- | --- |
| Public image URLs and metadata | URLs omitted the public mount. The presentation of fixed-role URLs depended on the metadata read flag. | The candidate used the configured HTTPS origin and mount for thumbnails and gallery URLs, including with a tampered `Host` and forwarded headers. The exact mounted paths returned a byte-matched thumbnail `206` and gallery `200`. An unindexed cover and both fixed roles on a product with no image rows were `null` with metadata reads enabled. The fresh baseline's generated paths returned 404 at the mounted proxy. |
| File missing after lookup | The baseline image error audit found a 404 with image headers and a filesystem path. | Temporarily moving the indexed file reproduced that baseline error on the same fixture. The candidate returned a generic JSON `404` with `Cache-Control: no-store` and no filesystem path. Valid image ranges kept the configured public cache header. |
| Ordered update/delete | All 12 PUTs returned `500` after 12 successful deletes. | All 12 PUTs and 12 DELETEs returned `200`. Every PUT returned its own update snapshot and all post-delete detail requests returned `404`. Each trial held the row lock and observed the PUT wait before queuing the DELETE. |
| Thumbnail replacement | 10 replacements succeeded, 11 of 100 concurrent reads returned `404`, one file remained. | All 10 replacements and 100 concurrent binary reads returned `200`. The final thumbnail was version 11. Ten prior versions stayed on disk with retirement records. The fixture used ten rounds of one replacement and ten concurrent reads and checked decoded image content. |
| Read while writers wait on a locked row | Ten held connections and two queued writes delayed the unrelated read until release, 280.78 ms. All 12 writes succeeded after release. | Six writes reached the held row lock. An unrelated `200` read completed in 1.63 ms while the lock stayed held another 250 ms from read start. Six writes later returned `200` and six queued writes returned `503`. This measures the caller's elapsed time and observed MySQL lock waiters. It does not instrument connection acquisition per request. |
| Stock allocation and response | Eight valid updates, eight rejected updates, six responses returned the stock submitted by that request. Stored assignment was 20. | Eight valid updates returned `200` with their own snapshots. Eight invalid updates returned `409`. The final row stored 47 total and 27 unassigned units, preserving the 20 assigned units. |
| Gallery burst | Eight simultaneous uploads returned distinct IDs 1–8. | Eight simultaneous HTTP uploads got two `200` responses and six `503 SERVICE_BUSY` responses under the two-slot default, with two files on disk. Retrying the six in one multipart request yielded IDs 1–8 overall. All eight binary GETs served the expected decoded pixels. |
| Product deletion and retirement | Metadata disappeared but nine files remained in the upload directory. | Deleting the fixture product removed its metadata and made thumbnail and gallery URLs return JSON `404` with `no-store`. Nine files were initially retained with approximately 24-hour retirement records. The worker found zero due files before the grace period. With due dates moved forward in the fixture, the worker removed 19 retired files across the deletion and replacement cases, marked one still-referenced file for review, and kept that live image readable. A repeat found zero due rows. |
| Paging and search bounds | Page size 101 returned `400`. An offset of 1 billion and 512-character search term passed validation. | Oversized page and search requests returned `400`. The default still accepted an offset of 1 billion and returned an empty page. With a local override of `PRODUCT_MAX_OFFSET=100`, offsets 100 and 101 returned `200` and `400` respectively. Thai search and five recommendations returned valid results. Missing detail and unauthenticated `/my` remained `404` and `401`. |
| Storefront requests | The Marketplace could request page one twice, walk the catalog for filters and fetch recommendations before slicing to five. | `GET /api/v1/products/filter-options` returned 19 categories, `hasMoreCategories=false` and an empty `regions` array in 432 bytes. The unchanged Marketplace loader made zero calls to it. A React 18 hook trace with stubbed Axios and controlled responses saw two overlapping cold page requests, two 31-request filter walks over 3,000 items and two recommendations requests without `limit`. In that schedule, load-more briefly appended the next page, then reset to the first page. The trace depends on response order and cache state. |
| JSON compression and validators | A prior public sample compressed offline from 16,777 to 1,994 bytes. An `ETag` replay got a fresh 200. | Direct candidate API returned identity encoding even with `Accept-Encoding: gzip`. In the same synthetic comparison, baseline 18,157 bytes compressed offline to 1,239 and candidate 18,175 to 1,246 at gzip level 6. `If-None-Match` still returned 200 with a changed tag. |
| Deep offset and substring miss | 2,420 joined rows for offset 2,400 and a 5,000-row substring miss. | `EXPLAIN ANALYZE` with the current model's mysql2 bindings read 3,000 `market` index entries and sorted and joined 2,420 rows to return 20 at offset 2,400. A title/description substring miss still examined all 5,000 products and returned zero. Shallow unfiltered browse scanned 20 products. Shallow `market` browse scanned 32 to return 20. |

[Products routes](../../../../netzero-server/src/routes/productRoutes.js) · [Products database admission](../../../../netzero-server/src/config/productDatabaseWork.js) · [Products SQL](../../../../netzero-server/src/models/Product.js) · [Marketplace loader](../../../../netzero-client/src/pages/Marketplace/useMarketplace.js) · [Products implementation plan](../../implementation-plans/2026-11-17-products-api-reliability-and-security.md).

The historical focused test command passed four suites and 34 tests, compared with four suites and 25 tests on November 15.

```sh
npm test --prefix netzero-server -- --runInBand src/routes/productRoutes.test.js src/services/ProductService.test.js src/controllers/ProductController.images.test.js src/adapters/productImageStorage.test.js
```

The write comparisons use the historical outcomes and a new controlled fixture with valid signed owner tokens. The timing comparisons describe one workstation and Docker database. The actual production mount, existing media inventory, proxy compression and production load remain outside this verification.
