#!/bin/sh
set -eu
node dist/check-env.mjs
node dist/migrate.mjs
if [ "${SEED_DEMO:-false}" = "true" ]; then
  node dist/seed.mjs --if-empty
fi
exec node server.js
