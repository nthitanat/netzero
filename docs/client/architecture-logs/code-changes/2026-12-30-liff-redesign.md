# LINE LIFF redesign

**Date:** 2026-12-30 Asia/Bangkok. **Status:** released to production 2026-12-31 (NetZero `96628ab`, website only).
[Design](../../implementation-plans/2026-12-30-liff-redesign-design.md), [plan](../../implementation-plans/2026-12-30-liff-redesign-implementation.md).

## What changed

- **Layout:** `src/liff/` follows the client's page layout: `components/` and `pages/<Page>/`, each with a `.jsx` view, a `.module.scss` and, where there is state, a `use…` hook. The shared look is in `styles/_liff.scss`, on the client's colour and font mixins.
- **Text:** Thai throughout. `serverText()` in `liffMessages.js` translates known server refusals by their exact English text; an unknown one shows general Thai text. **Changing a refusal's wording on the server needs the same change there.**
- **First visit:** three account choices. The account is created on the first choice, then the details page saves address, phone number and LINE ID with `PUT /line/me/contact`.
- **Reserve:** shows saved details with an edit link; the result stays on screen instead of closing the page.
- **My reservations:** cancelling asks first; a failure shows in the bottom bar.
- **ASEM:** a failed return keeps `next`, so the order form is not lost, and offers another way inside LINE. A page the browser kept while ASEM was open is usable again (`pageshow`).
- No API, database, nginx, LINE console or website page change.

## Checks

| Check | Result |
| --- | --- |
| Client Jest | 465 / 465 |
| Production build, no inline script | passed |
| `tests/architecture/liffDelivery.test.cjs` | 13 / 13 |
| Every screen with sample data at 375px and 320px in desktop Chrome | no sideways scroll; the bottom bar was fixed after this and rechecked at 375px |
| Independent code review | no critical finding; the two important ones and most minor ones fixed |

The tests were updated after the views were written, not before; the review fixes for ASEM, account creation and cancelling were test-first.

## Not checked

- A real phone inside LINE: keyboard, home bar, photo loading and closing the page.
- ASEM sign-in inside LINE's browser, which has never been checked on a phone.
- The pages against a running API.

## Known limits

- Icons come from Google's icon font, as on the website; if it is slow, part of an icon's English name can show briefly.
- Some double-press tests press a button that is already disabled, so they do not prove the second guard on their own.

## Production release, 2026-12-31

- **Release:** `main` at `96628ab`, `deploy-frontend` through the host's Jenkins release runner, so there is no entry in the Jenkins build history. The API was not redeployed.
- **Before release:** the full `scripts/jenkins-ci.sh` passed on the branch (server 1,285 and client 465 tests).
- **Checked live:** website, LIFF page, API health and a product read answer 200; the LIFF page keeps its policy and `no-cache`; the new Thai text is in the published files; opened outside LINE, the page goes to LINE sign-in.
- **Phone check:** not done before release. The "Not checked" list above still applies.
- **Rollback:** the previous build is on the host in `.netzero-releases/20261231T092121Z-2936366` under the web root.
