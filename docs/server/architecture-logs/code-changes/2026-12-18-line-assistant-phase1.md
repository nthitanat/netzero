# LINE product assistant, Phase 1

**Date** 2026-12-18 Asia/Bangkok
**Status** Built on branch `line-assistant`, checked on a real phone (Task 19) and merged to NetZero `main` at `15486c2` (fast-forward). Not pushed, not in production (Task 25 is not started). The feature is off by default (`LINE_ASSISTANT_ENABLED=false`).

**Plan and design**
- [Design](../../implementation-plans/2026-12-17-line-and-web-product-assistant-design.md), approved 2026-12-18.
- [Phase 1 plan](../../implementation-plans/2026-12-18-line-assistant-phase1-implementation.md): Tasks 1–18 and 20–24 built; Task 19 (phone checks) passed, see [Phone checks](#phone-checks-task-19); Task 25 (go-live) open.
- Run ledger and per-task reports: `.superpowers/sdd/2026-12-18-line-assistant-phase1-implementation/` in the NetZero checkout (ignored local execution files, not in git).

This is the one record for the server and the client. The client index links here.

## What shipped

| Part | Result |
| --- | --- |
| R1, sign-in and linking | `line_*` and `assistant_conversations` tables ([upgrade](../../../../netzero-server/sql/upgrades/2026-12-18-line-assistant.sql)); LINE ID-token sign-in with automatic buyer-only accounts; buyer-only session scope; connect to an existing NetZero or ASEM account with a 7-day undo (newest connect only); password-checked unlink on the website; order tickets that only their owner can use; the LINE runtime that turns off only this feature on a bad setting, secret or schema. |
| R2, webhook and AI | Signed webhook with per-event isolation, dedupe and a 12-slot database bound; code-handled replies (Flex catalog, My reservations, Link account, Help) and the rich menu script; a read-only assistant on the OpenAI Agents SDK whose tools only read the asker's own data, with a boundary test over its imports; per-sender reply quota, daily and concurrent AI limits and a breaker; link stripping to an allow-list; cleanup of old rows. |
| R3, LIFF pages | `/liff/` pages in the NetZero client with their own in-memory session (never IndexedDB): Reserve, My reservations, connect and undo; a LINE section on the website's profile page. Production builds have no inline script (`INLINE_RUNTIME_CHUNK=false` and a publish gate). Host nginx candidates for the strict content security policy: [http](../../../../deploy/nginx/netzero-liff-http.conf), [location](../../../../deploy/nginx/netzero-liff-location.conf), not installed. |
| Operator docs | [Deployment guide, LINE product assistant](../../DOCKER-AND-DEPLOYMENT-GUIDE.md#line-product-assistant): 12 settings, 5 secret files, LINE console, rich menu, cleanup. |

## Tests

Run on the merged branch (`line-assistant` after merging `main` at `ff5e762`), on this Mac, 2026-12-18:

| Kind | Result |
| --- | --- |
| Automated, server (Jest) | 1,198 / 1,198 |
| Automated, client (Jest) | 396 / 396 |
| Automated, chat server | 30 / 30 |
| Architecture tests, API conventions, deployment tests | 30 / 30; passed (194 declarations); OK |
| Production client build | passed; no inline script in `index.html` |
| MySQL, sign-in (`tests/auth`, disposable Docker MySQL 8.4.5) | 46 / 46 across session, http, stage, jit, local-handoff and hosted-password suites; browser-session 1 / 1 |
| MySQL, LINE (`tests/line`, local mysqld) | accounts 7, connect 14, events 5, provider-health 1, reserve 13, cleanup 5, schema 5: all pass |
| AI evaluation, mocked | 24 / 24 |
| AI evaluation, real model (`gpt-6-luna`) | 20 / 20 cases inside what the assistant may show, including the 11 injection cases (other people's data, admin claims, outside payment link, non-market product). 6,476 input and 1,382 output tokens. |
| Phone checks (Task 19) | Passed; see below. |

The Engagement-CI host job runs on push to `main`; it was not run because nothing was pushed.

## Phone checks (Task 19)

Run on 2026-12-18 with the user's phone against the development stack, which ran from the branch with LINE on. The development bot was Zero Bot (provider "NetZero (dev)"), reached through the ngrok domain `louisa-nonadjacent-geneva.ngrok-free.dev` forwarding to the local gateway on port 3022. The plan's Tailscale Funnel was not used.

| Check | Result |
| --- | --- |
| Webhook Verify in the LINE console | 200 with the real channel secret; unsigned calls 401 |
| Private chat | AI replies and the Flex catalog with Reserve buttons |
| LIFF Reserve | worked: LINE-only buyer account 9111 created on first open, reservation #3 saved (market product, delivery) |
| Group chat | the bot answered when tagged (user-confirmed; 3 AI turns, 4 group bot messages recorded) |
| Cancel from My reservations | reservation #3 cancelled |
| Connect to an existing NetZero account, then undo | connect moved the LINE link and reservation #3 to test account 9112; "Not you? Undo" moved both back; the link-change record is marked undone |
| Duplicate events | none: each webhook event was stored once |

Not checked on the phone:
- opening another person's order form (covered by automated tests);
- desktop LINE;
- ASEM sign-in inside LINE's browser;
- the ID-token age, push to non-friends and the `textV2` mention format, from the design's 7.8 list.

`LINE_REPLY_DEADLINE_MS` and the LIFF CSP origins are unchanged. ngrok's free plan shows its own browser warning once per browser; production is unaffected.

## Deviations and open items

- **Rulings during execution (R-1 to R-25)** are in the ledger. Ones that change behaviour: buttons open `https://liff.line.me/<liffId>` (R-25); the LIFF "Reserved…" message is sent only from group or room chats (R-25); the LIFF base path derives from `PUBLIC_URL` (R-22); the bot ignores multi-person room chats (R-20).
- **Open decision:** whether deactivating a LINE-only account stops that LINE user from getting a new one.
- **Production LINE channels** exist, not live: provider "NetZero", bot @774xgwzw (Messaging API channel 2013271765, webhook URL saved, Use webhook off), LINE Login channel 2013271566 (Developing) with LIFF `2013271566-P8Tf9dCO` at `https://engagement.chula.ac.th/netzero/liff/`. Secret files are staged on the operator's Mac, outside the repository; the production OpenAI key is still to be chosen.
- **Go-live (Task 25):** the production host's own nginx (not the repo file) needs the `/netzero/liff/` CSP, query-free log and static mapping; `nginx -t` on the rendered candidates.
- **Ops notes:** never set `DEBUG=openai-agents*` or `OPENAI_CUSTOM_HEADERS` for the API (the SDK still reads the second).
- **Deferred minor items:** `line_link_changes` cleanup filters an unindexed `created_at`; a catalog tap can create up to 10 order tickets; the rich-menu image size is not checked; the evaluation does not cover some branches; a few boundary-test bypass forms remain (a guard rail, not a sandbox). Full list in the ledger.
