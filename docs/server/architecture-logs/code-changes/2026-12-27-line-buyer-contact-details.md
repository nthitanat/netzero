# LINE buyer contact details

**Date:** 2026-12-27. **Status:** released to production 2026-12-27 (NetZero `b83b6d6`, Glocal `79a3808`).
**Plan:** [LINE buyer contact details](../../implementation-plans/2026-12-27-line-buyer-contact-details-implementation.md). This is the canonical record for both repositories.

## What changed

- **Schema:** `line_account_links` gains nullable `display_name` (the LINE name) and `contact_line_id` (the LINE ID the person typed). `line_link_changes` gains nullable `copied_contact_fields`, the fields a connect filled in. Upgrade: `netzero-server/sql/upgrades/2026-12-27-line-buyer-contact.sql`, safe to run twice. The API refuses to start without the columns (`PIPELINE_SCHEMA_NOT_READY`), because every reservation read uses them.
- **Creating a LINE account:** optional phone number, address and LINE ID. All may be blank.
- **LINE name:** refreshed on every LINE sign-in and on connect. A blank name from LINE keeps the stored one.
- **Connect and undo:** connect copies the automatic account's phone number and address only into blank fields of the connected account. Undo and unlink clear only a recorded copy that nobody has changed since.
- **Sellers:** reservations carry `customer.lineName` and `customer.lineContactId`; the placeholder `@line-users.invalid` email is returned as `null`. LINE's internal user id is not returned.
- **LIFF:** contact fields on the account notice, the LINE ID on the Reserve form, and "Continue with LINE only" on the connect page, and a connect link on My reservations for someone using LINE only.
- **Glocal:** the Sales tab shows the LINE name and LINE ID as plain text.

## API contract

| Route | Change |
|---|---|
| `POST /auth/line/account` | optional `contact: { phoneNumber, address, contactLineId }` |
| `PUT /line/me/contact` | optional `contactLineId`; when it is left out the saved value stays |
| `GET /auth/line/link` | adds `contactLineId` |
| reservation reads | `customer` adds `lineName` and `lineContactId` |

## Known limits

- Undo and unlink clear only phone and address values that the connect copied and nobody changed since. The connect record is deleted after 30 days, so a later unlink keeps the copied values.
- After a connect, sellers also see the LINE name on that account's earlier website orders. The confirm screen says so.
- Contact details are optional when reserving, so a pickup order may give the seller only a LINE name.
- A LINE ID is what the person typed. It is not checked with LINE.
- Administrators still see placeholder emails in the user list.

## Verification

- Server Jest in CI mode, MySQL suites (schema, accounts, connect and undo, reservations, pipeline), API conventions and route inventory: passed.
- Client Jest and production build, including the inline-script check: passed.
- Glocal `npm test` and type check: passed; 16 tests that need a separate MySQL fixture were skipped, as before this change.
- **Not verified:** a browser or phone walk-through with a real LINE account, and the running API on `netzero_dev`, where the upgrade was applied on 2026-12-27 and the startup schema check passes.

## Production release, 2026-12-27

- **Database:** backup restored into a separate MySQL 8.4.5 with matching row counts in all 52 tables, and the upgrade rehearsed there twice. Applied to production before the API; every row count unchanged.
- **NetZero:** `b83b6d6`, API and client together through the Jenkins runner (`deploy-all`).
- **Glocal:** `79a3808`, promoted from loopback port 5095 to 5096. Rollback and previous assets: 5095.
- **Checked live:** public pages, health, LIFF page policy, the new LIFF text in the published files, refusal of a bad LINE token and a bad LINE ID, seller and admin sign-in, `contactLineId` in link status, and `lineName` and `lineContactId` on reservation reads. All Glocal promotion checks passed.

## LIFF page caching fix, 2026-12-27

After the release a phone kept showing the previous LIFF page: `/netzero/liff/` had no `Cache-Control`, so LINE's browser reused its saved copy. `deploy/nginx/netzero-liff-http.conf` now sends `no-cache` for everything except the hashed files under `/netzero/liff/static/`. Installed on the production host the same day, with a backup in the operator's home folder, and checked live: the page answers `no-cache` and revalidates with 304, and the static files keep their one-year cache.

## Release order

Back up the database, apply the upgrade, release the NetZero API and client together, then Glocal. To roll back, redeploy the previous NetZero release and leave the columns in place.
