# NetZero

This repository contains the NetZero frontend (`netzero-client`), main API (`netzero-server`), and chat API (`netzero-chat-server`). Glocal frontend source and deployment now belong to `asemlll-platform`; NetZero continues serving its authentication and survey check-in APIs. User data, SurveyMonkey integration and NetZero storage remain here.

Copy `.env.development.example` to `.env.development`, fill in placeholders, then run `bash scripts/start.sh` for NetZero and its backend. Use `none` for backend-only startup. Retired `glocal`/`both` selections direct operators to ASEM before any container action.

Run `bash scripts/remote-deploy.sh` for NetZero frontend/backend deployment choices. Preview with `--frontend netzero --backend skip --dry-run`. Native commands, deployment, rollback and checks are in [the deployment guide](docs/server/DOCKER-AND-DEPLOYMENT-GUIDE.md). NetZero deployment never publishes or removes `/glocal/`.

Glocal remains public at `https://engagement.chula.ac.th/glocal/`; the existing NetZero `/courses` link is preserved. Its current source is `asemlll-platform/glocal-client`, managed by ASEM `deploy/deploy.sh`; use [the ASEM deployment guide](../../ASEM/asemlll-platform/docs/server/DOCKER-AND-DEPLOYMENT-GUIDE.md). Historical KnowledgeHub import/deployment records and inert scripts remain for recovery; they are not active deployment entry points.
