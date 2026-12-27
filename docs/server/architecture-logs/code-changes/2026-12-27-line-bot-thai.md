# LINE bot replies in Thai

**Date** 2026-12-27 Asia/Bangkok
**Status** Released to production on 2026-12-27: API at `bfa5478` through the host runner's `deploy-backend`. The real-model evaluation and a phone check have not been run.

## Rule (user ruling 2026-12-27)

- Every fixed bot message, card, button and menu label is Thai and does not name NetZero.
- The assistant always replies in polite Thai (ending with ค่ะ), whatever language it is asked in. This replaces "replies in the user's language" in the [design](../../implementation-plans/2026-12-17-line-and-web-product-assistant-design.md), section 7.3. Its instructions stay in English.

## What changed

- Fixed texts: `LineEventReplies.js`, `LineEventCodeReplies.js`, the fallbacks in `AssistantService.js` and the removed-link marker in `lineText.js`.
- Cards: `lineFlexMessages.js`, including Thai reservation statuses. Community names show Thai first, English when there is no Thai name.
- Rich menu: Thai labels in `setupLineRichMenu.js` and a new image, `netzero-server/scripts/assets/line-rich-menu-th.png` (source beside it).
- A test fails if a fixed text in `TEXT` has no Thai, or has any Latin word except "AI". The real-model evaluation now also fails an answer without Thai.

## Tests

| Check | Result |
| --- | --- |
| Server (Jest) | 1,252 / 1,252 |
| Architecture tests, API conventions | 30 / 30; passed (194 declarations) |
| AI evaluation, mocked | passed |
| AI evaluation, real model | not run: needs the operator's OpenAI key file |
| MySQL, LINE (`tests/line`) | 77 passed, only the real-model case skipped |
| Client, chat server, production build | 413 / 413; 30 / 30; passed |
| Phone | not run |

One full CI run on the Mac hit a 5 s timeout in `lineAuthRoutes.test.js` (unlink); the rerun passed 1,252 / 1,252.

## Production

- Unsigned webhook call 401, `/netzero/liff/` 200, products 200; the container log says "LINE assistant enabled" and its texts are Thai.
- The bot had no rich menu before. `richmenu-a89da26ab5cc4edd6f72200fb2fc50a8` is now the default for all users.
- `setupLineRichMenu.js` failed at its last step because it called `/user/all/richMenuId/`; LINE's path is `/user/all/richmenu/`. The default was set with the right path, and the script and its test are fixed.

## Open

- LIFF order pages are still English. They wait for the [buyer contact details](../../implementation-plans/CURRENT.md) work on branch `line-buyer-contact`, which edits the same pages.
- Run the real-model evaluation (needs the operator's OpenAI key file) and check the bot on a phone.
