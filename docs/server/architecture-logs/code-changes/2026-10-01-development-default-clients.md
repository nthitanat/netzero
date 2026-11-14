# Development Docker default clients

Date: 2026-10-01 Asia/Bangkok
Status: Complete; configuration and helper checks passed.

## Changes

- Removed `netzero-client` and `glocal-client` profile gates from `docker-compose.dev.yml`. Direct development Compose startup now includes both clients, MySQL, the main API, and the chat API without profile flags.
- Updated `scripts/start.sh` to pass explicit services for default/both, NetZero, Glocal, and backend-only selections. A selection still leaves already running unselected clients alone.
- Simplified `scripts/stop.sh` to stop the complete unprofiled stack; it does not remove volumes.
- Updated development procedures in the existing Docker/deployment guide. Server owns this canonical record and [plan](../../implementation-plans/2026-10-01-development-default-clients.md); client indexes link here. The [default-startup rule](../rule-updates/2026-10-01-development-default-clients.md) was explicitly requested by the user.

## Verification

- Development Compose with the public example and no profiles lists exactly five services, including both clients. The resolved model retains their development builds, port mappings, and mounts, with no profile gates.
- Private development configuration passed `config --quiet`; no environment values were emitted.
- An isolated fixture using `/bin/bash` and a Docker command recorder passed default, both, NetZero, Glocal, and backend-only service/printed-address checks. Invalid input was rejected before Docker was called. Shutdown selected `down` without volume removal.
- Shell syntax checks passed for startup, shutdown, and database reset scripts.

## Limits

No containers were started or rebuilt during verification. Existing running services, database/dependency volumes, private environment files, and unrelated working changes were left intact. Former profile flags no longer select a subset; use the startup helper or explicit Compose service names for a partial stack. Production Compose was not changed by this task.
