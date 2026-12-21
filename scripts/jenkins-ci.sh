#!/usr/bin/env bash
set -Eeuo pipefail

export CI=true NODE_ENV=test
export npm_config_cache="$PWD/.ci-npm-cache" npm_config_update_notifier=false

python3 -m unittest discover -s tests/deployment -p 'test_*.py'
npm ci --prefix tests/architecture --no-audit --no-fund
node --test tests/architecture/*.test.cjs
node tests/architecture/checkApiConventions.cjs
npm ci --prefix netzero-server --no-audit --no-fund
npm test --prefix netzero-server -- --runInBand
find netzero-server/src -name '*.js' -exec node --check {} +
rm -rf netzero-server/node_modules

npm ci --prefix netzero-chat-server --no-audit --no-fund
npm test --prefix netzero-chat-server
find netzero-chat-server/src -name '*.js' -exec node --check {} +
rm -rf netzero-chat-server/node_modules

npm ci --prefix netzero-client --no-audit --no-fund
npm test --prefix netzero-client -- --watchAll=false --runInBand

# CRA treats existing lint warnings as fatal with CI=true. Tests still run in CI mode.
# The LIFF policy allows no inline script, so the runtime chunk is a file (design 7.4).
CI=false NODE_ENV=production INLINE_RUNTIME_CHUNK=false REACT_APP_API_BASE_URL=https://netzero-api.example.invalid/ \
  REACT_APP_CHAT_API_BASE_URL=https://netzero-chat.example.invalid/api/v1 \
  REACT_APP_USE_REAL_TREE_API=false REACT_APP_NETZERO_ASEM_LOGIN_ENABLED=true \
  npm run build --prefix netzero-client
node tests/architecture/checkNoInlineScripts.cjs netzero-client/build/index.html
