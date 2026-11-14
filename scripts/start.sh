#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_root"
source "$project_root/scripts/deploy-targets.sh"

[[ $# -le 1 ]] || { deployment_error 'Usage: bash scripts/start.sh [netzero|none]'; exit 1; }
frontend="${1:-netzero}"
select_frontends "$frontend" skip
services=(netzero-server netzero-chat-server)
if [[ "$frontend" == netzero ]]; then services+=(netzero-client); fi

if [[ ! -f .env.development ]]; then
  echo 'Missing .env.development' >&2
  exit 1
fi
if ! grep -qx 'NODE_ENV=development' .env.development; then
  echo 'Set NODE_ENV=development in .env.development' >&2
  exit 1
fi

docker compose --env-file .env.development -f docker-compose.dev.yml up -d --build "${services[@]}"
docker compose --env-file .env.development -f docker-compose.dev.yml ps

set -a
source .env.development
set +a
if [[ "$frontend" == netzero ]]; then
  echo "NetZero: http://localhost:${CLIENT_PORT:-3000}"
fi
echo "API: http://localhost:${PORT:-3001}${API_PREFIX:-/api}/${API_VERSION:-v1}"
echo "Chat API: http://localhost:${CHAT_PORT:-3004}${API_PREFIX:-/api}/${API_VERSION:-v1}"
