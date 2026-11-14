#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

directory=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
checkout=/www/netzero-deploy
production_env="$checkout/.env.production"
case "${SSH_ORIGINAL_COMMAND:-}" in
    check) frontend=none; backend=skip ;;
    deploy-all) frontend=netzero; backend=deploy ;;
    deploy-frontend) frontend=netzero; backend=skip ;;
    deploy-backend) frontend=none; backend=deploy ;;
    *) printf 'Unsupported NetZero action.\n' >&2; exit 2 ;;
esac

test -r "$production_env"
git -C "$checkout" log -1 --format='Production checkout: %h'
if [[ "$frontend:$backend" == none:skip ]]; then
    docker ps --filter name=^/netzero-deploy-netzero-server-1$ --filter name=^/netzero-deploy-netzero-chat-server-1$ --format '{{.Names}} {{.Status}}'
    curl -fsS --max-time 20 -o /dev/null https://engagement.chula.ac.th/netzero/
    checkout_status=$(git -C "$checkout" status --porcelain)
    if [[ -n "$checkout_status" ]]; then
        printf 'Backend deploy actions are blocked while the production checkout has local changes.\n'
    fi
    exit 0
fi

exec 9>"$directory/../deploy.lock"
flock -n 9 || { printf 'Another Jenkins deployment is running.\n' >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
install -m 600 -- "$production_env" "$work/.env.production"
if [[ "$backend" == skip ]]; then
    # The manual workflow locks the live checkout. Hold that lock during
    # publication even though the frontend builds in a disposable checkout.
    lock_key=$(printf '%s' "$checkout" | cksum | cut -d ' ' -f 1)
    exec 8>"/tmp/netzero-deploy-$lock_key.lock"
    flock -n 8 || { printf 'Another NetZero deployment is running.\n' >&2; exit 1; }
    printf '\nDEPLOY_PATH=%q\n' "$work/source" >> "$work/.env.production"
else
    export NETZERO_REQUIRE_CLEAN_CHECKOUT=true
fi
DEPLOY_PATH="$checkout" bash "$directory/helpers/deploy-on-host.sh" deploy "$frontend" "$backend" "$work/.env.production"
