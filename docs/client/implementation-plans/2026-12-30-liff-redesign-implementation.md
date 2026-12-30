# LINE LIFF redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The LIFF pages match the approved Thai, mobile-first design and the client's page layout.

**Architecture:** `src/liff/components/` holds the shared view pieces, `src/liff/pages/<Page>/` holds a view, a stylesheet and a hook per page. Session, SDK, API, connect and ASEM modules stay as they are.

**Tech Stack:** React 18, Create React App, SCSS modules, Jest and React Testing Library.

**Spec:** [design](2026-12-30-liff-redesign-design.md)

## Global Constraints

- general-architecture `277e2a31b8eda973a435f0fc618344d2d4fee8f82c335bdbdb8fde3118f4843c`; NetZero's own guide wins where they differ.
- Every item under "Constraints that do not change" in the design.
- SCSS modules start with `@import "src/styles/main"` (through `src/liff/styles/_liff.scss`) and use its colour and font mixins.
- Text lives in `liffMessages.js`; views hold only their own labels.

## Review Focus

- The person double-taps Reserve, Cancel or Create account: one request only.
- The details save fails after the account exists: the person can retry or skip, and is never stuck.
- An unreadable saved LINE ID must not be cleared when another field is saved.
- A product without a photo, or a photo that fails to load, shows a neutral tile.
- A server refusal the page does not know shows general Thai text, never English.

## Tasks

- [x] **Task 1: Text and shared pieces.** `liffMessages.js` in Thai with `serverText(error)`; `components/` LiffScreen, LiffMessage, LiffButton, LiffLoading, LiffField, ConfirmSheet. Test: `liffMessages.test.js`.
- [x] **Task 2: First visit.** `components/AccountChoice`, `components/ContactForm`, `components/SignInGate`, `components/ConnectBanner`. Test: `SignInGate.test.js`, `ConnectBanner.test.js`.
- [x] **Task 3: Reserve.** `pages/LiffReserve/`. Test: `LiffReserve.test.js`.
- [x] **Task 4: My reservations.** `pages/LiffReservations/`. Test: `LiffReservations.test.js`.
- [x] **Task 5: Connect, ASEM return and undo.** `pages/LiffLink/`, `pages/LiffAsemComplete/`, `pages/LiffUndo/`. Tests beside them.
- [x] **Task 6: Checks and record.** Full client tests, production build, inline-script check, `tests/architecture/liffDelivery.test.cjs`, every screen at 375px and 320px, architecture record and indexes.
