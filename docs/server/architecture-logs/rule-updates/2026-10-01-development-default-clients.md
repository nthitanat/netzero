# Development Docker starts both clients by default

**Date:** 2026-10-01 Asia/Bangkok  
**Authorization:** User explicitly requested: "docker should start both as default".

Development Docker Compose starts NetZero and Glocal with MySQL, the main API, and the chat API by default, without frontend profile flags. The startup helper also defaults to both clients and retains explicit NetZero, Glocal, and backend-only selections through service names.

The existing [Docker/deployment guide](../../DOCKER-AND-DEPLOYMENT-GUIDE.md) owns these operator procedures. [Implementation and verification](../code-changes/2026-10-01-development-default-clients.md).
