# LINE LIFF redesign: design

**Date:** 2026-12-30 Asia/Bangkok. **Status:** design approved by the user on 2026-12-30; implementation on branch `liff-redesign`. Production needs a separate yes.
**Mockup:** https://claude.ai/artifact/QGST18NJXJvKdyLRhHCwHh (private to the user).

## Intent

Buyers open the LIFF pages from the LINE bot on a phone. The pages had no stylesheet and English text. They become mobile friendly, simple to use and minimal, and their code follows the NetZero client's own page layout.

## Goals

- All text is Thai, including known server refusals.
- White background, the client's forest green tokens, 48px controls, one main action per screen, fixed at the bottom where the page scrolls.
- **First visit:** three choices. Only the first is a boxed button: "สร้างบัญชีใหม่ด้วยไลน์นี้เลย", "เป็นสมาชิก NetZero อยู่แล้ว", "เป็นสมาชิก ASEMLLLHUB อยู่แล้ว".
- **Your details:** address, phone number and LINE ID are asked right after the LINE account is created, all optional. Reserve only shows the saved details, with an edit link. Delivery without a saved address asks for one.
- **Reserve:** photo, community, price, stock, plus and minus quantity, running total.
- **After reserving:** a confirmation stays on screen until the person goes back to LINE. The page used to close itself.
- **Cancel:** asks for confirmation first.

## Non-goals

- No API, database, LINE console, nginx or website page change.
- No refactor of the rest of the client.

## Constraints that do not change

- The order ticket is checked before LINE sign-in. A reservation, cancel, connect or undo is sent once and never retried by the page.
- The LIFF session stays in memory; the website session is never touched. No inline script; the content security policy stays as it is.
- Product and seller text renders as text. `next` accepts LIFF paths only.
- A chat note is sent only from a group or room (R-25).
- Orders use the listed price, event orders included.

## Approaches

1. **Rebuild the screens in the client's page layout (chosen):** a folder per page or component with a `.jsx` view, a `.module.scss` and a `use…` hook, on the shared style tokens and `GoogleIcon`.
2. Add styles to the current files: quicker, but the code stays unlike the client.
3. Reuse the website's `ReserveDialog` and `MyOrders`: they need the website's `AuthProvider`, and the dialog is 800px wide.

## API and database check, 2026-12-30

Every screen is covered by existing routes and columns: `POST /auth/line/account`, `PUT /line/me/contact`, `GET /users/me`, `GET /auth/line/link`, product, event and reservation routes. ASEM sign-in inside LINE's browser has never been checked on a phone; it must be before release.

## Builder's calls

- The account is created when the first choice is pressed; the details page then saves with `PUT /line/me/contact`. If that save fails, the person can try again or skip.
- `*Handler.js` files are left out: handlers live in the hook, and empty placeholder files are not wanted.
- The quantity stays typeable between its plus and minus buttons, for larger orders.
- Pages use the phone's own Thai font through the client's font stack.
