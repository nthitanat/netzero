# NetZero frontend deployment

NetZero's static frontend publishes to `/netzero/` through `scripts/remote-deploy.sh`. Use [the server deployment guide](../server/DOCKER-AND-DEPLOYMENT-GUIDE.md) for selection, publication, rollback and checks. Credentials remain in the private NetZero root environment.

Glocal frontend and its client guides have moved to `asemlll-platform`. ASEM Compose and `deploy/deploy.sh` own its build and nginx container; use [the ASEM deployment guide](../../../../ASEM/asemlll-platform/docs/server/DOCKER-AND-DEPLOYMENT-GUIDE.md). NetZero's Glocal authentication/check-in APIs remain here, and the public `/glocal/` URL stays stable. Historical records describe prior ownership and do not authorize old deployment commands.
