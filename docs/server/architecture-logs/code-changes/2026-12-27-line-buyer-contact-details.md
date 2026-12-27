# LINE buyer contact details

**Date:** 2026-12-27. **Status:** built and tested on branch `line-buyer-contact` (NetZero and Glocal). Not merged, not released.
**Plan:** [LINE buyer contact details](../../implementation-plans/2026-12-27-line-buyer-contact-details-implementation.md). This is the canonical record for both repositories.

## What changed

- **Schema:** `line_account_links` gains nullable `display_name` (the LINE name) and `contact_line_id` (the LINE ID the person typed). Upgrade: `netzero-server/sql/upgrades/2026-12-27-line-buyer-contact.sql`, safe to run twice. The API refuses to start without the columns (`PIPELINE_SCHEMA_NOT_READY`), because every reservation read uses them.
- **Creating a LINE account:** optional phone number, address and LINE ID. All may be blank.
- **LINE name:** refreshed on every LINE sign-in and on connect. A blank name from LINE keeps the stored one.
- **Connect and undo:** connect copies the automatic account's phone number and address only into blank fields of the connected account. Undo clears a field that still equals the automatic account's value.
- **Sellers:** reservations carry `customer.lineName` and `customer.lineContactId`; the placeholder `@line-users.invalid` email is returned as `null`. LINE's internal user id is not returned.
- **LIFF:** contact fields on the account notice, the LINE ID on the Reserve form, and "Continue with LINE only" on the connect page.
- **Glocal:** the Sales tab shows the LINE name and LINE ID as plain text.

## API contract

| Route | Change |
|---|---|
| `POST /auth/line/account` | optional `contact: { phoneNumber, address, contactLineId }` |
| `PUT /line/me/contact` | optional `contactLineId`; when it is left out the saved value stays |
| `GET /auth/line/link` | adds `contactLineId` |
| reservation reads | `customer` adds `lineName` and `lineContactId` |

## Known limits

- If both accounts already held the identical phone number or address before a connect, undo clears it from the connected account too.
- Unlinking on the website keeps any phone number or address that the connect copied. Only undo removes them.
- After a connect, sellers also see the LINE name on that account's earlier website orders. The confirm screen says so.
- Contact details are optional when reserving, so a pickup order may give the seller only a LINE name.
- A LINE ID is what the person typed. It is not checked with LINE.
- Administrators still see placeholder emails in the user list.

## Verification

- Server Jest in CI mode, MySQL suites (schema, accounts, connect and undo, reservations, pipeline), API conventions and route inventory: passed.
- Client Jest and production build, including the inline-script check: passed.
- Glocal `npm test` and type check: passed; 16 tests that need a separate MySQL fixture were skipped, as before this change.
- **Not verified:** a browser or phone walk-through, and the upgrade on `netzero_dev` or production. Docker was not running.

## Release order

Back up the database, apply the upgrade, release the NetZero API and client together, then Glocal. To roll back, redeploy the previous NetZero release and leave the columns in place.
