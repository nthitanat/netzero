# NetZero server architecture audit and candidate plan

**Date:** 2026-10-03 Asia/Bangkok  
**Status:** Audit complete and saved; candidate selection pending; implementation not started  
**Primary owner:** Server  
**Audit baseline:** `fc326fb` plus the working checkout's uncommitted changes

## Authorized scope and governing guidance

Save the completed `netzero-server` architecture review as a durable Markdown implementation plan, including its four candidates, evidence, before/after diagrams, and verification limits. The request authorizes documentation; the candidates remain proposals for selection and further design.

[GENERAL_ARCHITECTURE.md](../../GENERAL_ARCHITECTURE.md) remains the project architecture authority. The explicitly invoked `general-architecture` release (`969f697a5b18ed40024a6c53ed9aae5e3ae781f99ec7727b312b394d9eabe018`) supplies the requested record workflow for this task; NetZero's [retired skill adoption](../architecture-logs/rule-updates/2026-09-30-retire-general-architecture-skill.md) remains in effect.

This is the Markdown version of `architecture-review-20261003-102836.html`, created at 10:28 Asia/Bangkok. The content below is self-contained and does not depend on that temporary file. Diagrams show conceptual responsibilities, not proposed interfaces.

## Candidate summary

| Priority | Candidate | Recommendation strength | Dependency category | Selection status |
| --- | --- | --- | --- | --- |
| 1 | Event stock lifecycle module | Strong | in-process | Proposed; Event removal semantics unresolved |
| 2 | Check-in lookup module | Strong | mock | Proposed |
| 3 | Product and Event image delivery | Worth exploring | local-substitutable | Proposed |
| 4 | Active User authentication | Worth exploring | mock | Proposed; active status/current role policy unresolved |

## 1. Deepen the Event stock lifecycle module

**Recommendation:** Strong. Increase depth by concentrating scattered stock decisions in one coordinated implementation.

**Files:**

- [EventService.js](../../../netzero-server/src/services/EventService.js), lines 104–108; [EventProductService.js](../../../netzero-server/src/services/EventProductService.js), lines 146–174.
- [ReservationService.js](../../../netzero-server/src/services/ReservationService.js), lines 110–133; [ProductService.js](../../../netzero-server/src/services/ProductService.js), lines 62–79.
- [Event.js](../../../netzero-server/src/models/Event.js), lines 142–148; [EventProduct.js](../../../netzero-server/src/models/EventProduct.js); [ReservationStock.js](../../../netzero-server/src/models/ReservationStock.js); [Product.js](../../../netzero-server/src/models/Product.js).
- [09-event_products.sql](../../../netzero-server/sql/seed/create/09-event_products.sql), line 16; [08-product_reservations.sql](../../../netzero-server/sql/seed/create/08-product_reservations.sql), lines 16 and 25–27.

**Problem:** Event deletion cascades assignments away without the pending Reservation check or stock release used by assignment removal. Reservation event references survive in the canonical schema.

**Proposed solution:** Concentrate Event removal, allocation, release, and consumption decisions in a deep stock workflow module. Retain the existing SQL modules and confirmation-time stock deduction.

### Before / after

```mermaid
flowchart LR
  subgraph Before["Before: parent removal skips stock decisions"]
    direction TB
    E["Event deletion"] --> D["Event persistence module"]
    D --> C["Assignment cascade"]
    A["Assignment removal"] --> G["Pending check + stock release"]
    G --> T["Transaction"]
    C -. "bypasses" .-> G
  end
  subgraph After["After: conceptual responsibility map"]
    direction TB
    I["Assign / Release / Confirm / Remove Event"] --> S["Deep Event stock lifecycle module"]
    S --> P["Pending Reservation decisions + quantity conservation"]
    P --> X["Coordinated transaction"]
    X -. "existing persistence seam" .-> M["SQL modules / MySQL adapter"]
  end
  classDef leak fill:#fff1f2,stroke:#b91c1c,color:#8d1f1f;
  classDef deep fill:#102a20,stroke:#102a20,color:#ffffff,stroke-width:3px;
  class D,C leak;
  class S deep;
```

**Concrete example:** A Product has 10 total units, 6 unassigned units, and 4 units assigned to an Event. Direct assignment removal restores unassigned stock to 10. Parent Event deletion removes the assignment but leaves unassigned stock at 6. This follows from the inspected code and canonical schema; it was not reproduced against a live database.

**Benefits:**

- Locality: stock decisions stay together.
- Leverage: four workflows share protection.
- Interface tests cover complete transitions.

**Deletion test:** Retiring duplicated stock coordination concentrates complexity. Deleting the SQL seam only moves it. A second storage adapter is hypothetical and is not a reason to generalize this design.

**Test surface:** Current workflow tests mock persistence and transactions. Future verification should cover parent removal, pending Reservations, real rollback, and competing stock transitions.

**Decision before implementation:** Establish the intended Event removal behavior for remaining stock and pending Reservations. Preserve confirmation-time deduction unless the user explicitly chooses a different workflow.

**Guide alignment:** GENERAL_ARCHITECTURE.md §§4, 5, and 8 retain workflow-owned transactions and model-owned SQL.

## 2. Deepen the Check-in lookup module

**Recommendation:** Strong. Keep email extraction, pagination, and lookup completeness together to increase adapter depth.

**Files:**

- [surveyMonkeyClient.js](../../../netzero-server/src/adapters/surveyMonkeyClient.js), lines 156–191; [GlocalCheckinService.js](../../../netzero-server/src/services/GlocalCheckinService.js), lines 34–72.
- [surveyMonkeyClient.test.js](../../../netzero-server/src/adapters/surveyMonkeyClient.test.js), lines 1–68; [GlocalCheckinService.test.js](../../../netzero-server/src/services/GlocalCheckinService.test.js), lines 1–63.

**Problem:** The adapter loses lookup completeness, so the Check-in module cannot distinguish confirmed absence from unexamined responses before caching a negative result.

**Proposed solution:** Keep provider lookup evidence in one deep adapter implementation. Retain freshness and cache decisions in the Check-in module and preserve the existing public contract during migration.

### Before / after

```mermaid
flowchart LR
  subgraph Before["Before: two outcomes collapse into one"]
    direction TB
    P["SurveyMonkey response pages"] --> F["Full scan / no match"]
    P --> C["Scan cap / more pages remain"]
    F --> N["not_started"]
    C --> N
    N -. "completeness lost at seam" .-> K["Check-in persists fresh negative"]
  end
  subgraph After["After: provider evidence stays together"]
    direction TB
    A["SurveyMonkey adapter"] --> L["Deep lookup module"]
    L --> V["Email matching + pagination + scan completeness"]
    V -. "completeness survives seam" .-> Q["Check-in module owns freshness decisions"]
  end
  classDef leak fill:#fff1f2,stroke:#b91c1c,color:#8d1f1f;
  classDef deep fill:#102a20,stroke:#102a20,color:#ffffff,stroke-width:3px;
  class C,N,K leak;
  class L deep;
```

**Reproduced evidence:** A probe executed the actual adapter and verification implementation with fake transport and persistence. Capped pages still had a next link, yet the result was stored as `not_started` with a freshness timestamp. This was simulated execution, not a live SurveyMonkey lookup.

**Benefits:**

- Locality: lookup evidence stays together.
- Leverage: verify through the production interface.
- Incomplete scans remain distinguishable.

**Deletion test:** Remove reliance on the shallow test-only `_private` interface and test exported lookup behavior. Deleting the adapter itself would relocate provider complexity. No second provider adapter is demonstrated.

**Test surface:** Existing adapter tests cover email helpers; Check-in tests replace the adapter. Future checks should exercise matches, complete absence, scan caps, provider failure, and freshness together.

**Guide alignment:** GENERAL_ARCHITECTURE.md §§5 and 9 retain provider translation in the adapter and freshness/persistence coordination in the owning workflow module.

## 3. Concentrate Product and Event image delivery

**Recommendation:** Worth exploring. Increase depth by concentrating success and failure handling in one transport implementation.

**Files:**

- [ProductController.js](../../../netzero-server/src/controllers/ProductController.js), lines 159–174; [EventController.js](../../../netzero-server/src/controllers/EventController.js), lines 69–83.
- [errorHandler.js](../../../netzero-server/src/middleware/errorHandler.js), lines 27–31.
- [ProductController.images.test.js](../../../netzero-server/src/controllers/ProductController.images.test.js), lines 20–62; [productRoutes.test.js](../../../netzero-server/src/routes/productRoutes.test.js), lines 85–112.

**Problem:** Two shallow delivery modules duplicate success headers, then leak those headers across the error seam when file delivery fails.

**Proposed solution:** Concentrate delivery state and failure formatting in one transport module. Preserve image selection, URLs, successful-response cache policy, and the storage adapter. Keep transport decisions out of stock and image metadata modules.

### Before / after

```mermaid
flowchart LR
  subgraph Before["Before: duplicated delivery implementations"]
    direction TB
    P["Product image: MIME + cache + send"] --> F["File send fails after success headers"]
    E["Event image: MIME + cache + send"] --> F
    F --> J["JSON error keeps image MIME + one-day public caching"]
  end
  subgraph After["After: concentrated transport policy"]
    direction TB
    C["Product / Event image callers"] --> D["Deep image delivery module"]
    D --> S["Success MIME + cache / file failure + error formatting"]
    S -. "existing file-delivery seam" .-> A["Storage adapter selection unchanged"]
  end
  classDef leak fill:#fff1f2,stroke:#b91c1c,color:#8d1f1f;
  classDef deep fill:#102a20,stroke:#102a20,color:#ffffff,stroke-width:3px;
  class F,J leak;
  class D deep;
```

**Reproduced evidence:** Socket-free callback injection used the actual controllers, Express response methods, and error formatter. An injected missing-file error produced a 404 JSON body while retaining `image/jpeg` and `Cache-Control: public, max-age=86400` in both controllers. This was not live HTTP verification.

**Benefits:**

- Locality: header policy stays together.
- Leverage: two callers share verification.
- Interface tests include file-send failures.

**Deletion test:** Retire the two copied delivery implementations to concentrate success/error policy. Two real callers justify reuse; they do not justify a generic adapter framework.

**Test surface:** Current tests verify successful MIME and URLs. Future checks should exercise actual response formatting for missing files, send failures, and successful delivery.

**Guide alignment:** GENERAL_ARCHITECTURE.md §§5, 7, and 9 preserve transport ownership, shared error formatting, image URLs, and staged metadata cutovers.

## 4. Deepen active User authentication

**Recommendation:** Worth exploring. Consistent actor interpretation can increase module depth after the intended policy is agreed.

**Files:**

- [auth.js](../../../netzero-server/src/middleware/auth.js), lines 10–48; [AuthService.js](../../../netzero-server/src/services/AuthService.js), lines 17–20 and 55–61; [User.js](../../../netzero-server/src/models/User.js), lines 62–69.
- [authRoutes.test.js](../../../netzero-server/src/routes/authRoutes.test.js), lines 1–7; [userRoutes.test.js](../../../netzero-server/src/routes/userRoutes.test.js), lines 1–8.

**Problem:** Required authentication trusts token roles while optional authentication and token verification consult the active User, spreading different actor decisions across the seam.

**Proposed solution:** Agree whether active status and current roles must be checked, then concentrate that policy in a deep authentication module while preserving intended required and optional transport outcomes.

### Before / after

```mermaid
flowchart LR
  subgraph Before["Before: same User, different actor decisions"]
    direction TB
    T["Valid token for inactive User"] --> R["Required authentication: token role / actor continues"]
    T --> O["Optional authentication: current User lookup / anonymous"]
    V["Token verification / refresh"] --> U["Active User lookup"]
  end
  subgraph After["After: policy choice precedes implementation"]
    direction TB
    I["Required / Optional / Verify / Refresh"] --> M["Deep authentication module"]
    M --> P["Agreed active User + role policy / actor normalization"]
    P --> H["Required / optional transport outcomes"]
    H -. "existing token and persistence seam" .-> A["User module + token adapter"]
  end
  classDef leak fill:#fff1f2,stroke:#b91c1c,color:#8d1f1f;
  classDef deep fill:#102a20,stroke:#102a20,color:#ffffff,stroke-width:3px;
  class R leak;
  class M deep;
```

**Reproduced evidence:** The actual authentication implementation was executed with fake token verification and a User lookup returning `null`. Required authentication and its admin gate continued; optional authentication attached no actor. This establishes differing interpretation, not an agreed requirement for immediate revocation.

**Benefits:**

- Locality: actor policy stays together.
- Leverage: authentication paths share verification.
- Interface tests exercise actual authentication.

**Deletion test:** Retire duplicated actor interpretation to concentrate policy. Deleting transport modes would change behavior. Keep the existing token adapter without speculative alternatives.

**Test surface:** Route tests replace authentication and the owning workflows. Future checks should cover inactive Users, role changes, missing/expired tokens, and optional anonymous access.

**Decision before implementation:** Determine whether User deactivation and role changes take effect immediately for existing tokens. Immediate revocation semantics are not documented and require a separate behavior decision.

**Guide alignment:** GENERAL_ARCHITECTURE.md §§2 and 6 retain actor normalization, data-dependent authorization ownership, and existing public behavior unless deliberately changed.

## Architecture worth retaining

- Product image publication already coordinates metadata transactions, unique files, replacement, and rollback cleanup behind a deep module. Existing tests cover partial file failure and metadata failure. Preserve that depth and its storage adapter seam.
- Survey creation/submission use a shared transaction. Existing request validators and serializers preserve legacy fields. Class style alone is not a deepening opportunity.
- Preserve the staged image migration and separate read/upload switches. Their state was checked in source and architecture records, not refreshed live during this audit.

## Completed audit verification and limits

- The existing server suite passed: **23 suites, 84 tests**. Request tests required local port access after the first run stopped on a sandbox port restriction.
- Stock findings follow from inspected code and canonical schema. The audit did not reproduce database cascades, rollback, or competing transactions against live MySQL.
- Check-in, image-delivery, and authentication findings were exercised through the actual implementations with simulated dependencies; these probes are separate from the 84-test suite.
- Production schema, provider state, latency, and concurrent MySQL behavior were not refreshed. No live database or provider was contacted for the audit.
- No `GLOSSARY.md` or `docs/adr/` folder was found. The companion `codebase-design` skill was unavailable; the audit vocabulary came from the invoked `improve-codebase-architecture` skill.
- The original HTML passed static structure and anchor checks. Automated browser inspection was blocked by local-file URL policy; no rendered visual verification was claimed.
- Application and deployment source remained unchanged by the audit. This follow-up saves the plan and updates its implementation-plan index.

## Proposed execution sequence

- [ ] Select the candidate to pursue; the priority order is a recommendation, not approval to implement all four.
- [ ] Resolve the selected candidate's open behavior decisions and document its existing callers, public contract, and actual adapter dependencies.
- [ ] Explore the selected module's design and interface after selection, preserving the adopted responsibility split.
- [ ] Implement the selected change and run its relevant success/failure, authorization, rollback, or concurrency checks.
- [ ] Record tested results or an in-progress checkpoint under `docs/server/architecture-logs/code-changes/` and update the server architecture index. Ask which durable project rule, if any, should be promoted after feature testing, unless already specified.

## Top recommendation

Start with the **Event stock lifecycle module**. Parent Event deletion bypasses protections already present for assignment removal, affecting quantity conservation and pending Reservations. Agree on removal semantics first, then verify the complete transition through the workflow interface and real database behavior.
