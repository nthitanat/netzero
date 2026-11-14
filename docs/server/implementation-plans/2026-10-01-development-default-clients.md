# Development Docker default clients

Date: 2026-10-01 Asia/Bangkok
Status: Complete; configuration and helper checks passed.

## Authorized scope

Make development Docker Compose start NetZero and Glocal by default, as requested. Preserve the helper's explicit NetZero, Glocal, both, and backend-only selections. Server owns the Compose and operator changes; production deployment is outside this change.

## Steps

1. Completed: removed frontend profile gates and selected explicit services in the startup helper.
2. Completed: updated shutdown and development operator guidance for the default complete stack.
3. Completed: validated default service selection, all helper selections, and shell syntax without changing running containers or volumes.
4. Completed: recorded [tested results](../architecture-logs/code-changes/2026-10-01-development-default-clients.md) and the [requested default-startup rule](../architecture-logs/rule-updates/2026-10-01-development-default-clients.md), with client index links.

## Acceptance

- A development Compose startup with no profile selects both React clients and the shared backend.
- Explicit helper selections continue to select only their requested services plus the shared backend.
- Existing environment values, dependency volumes, database data, and unrelated working changes are preserved.
