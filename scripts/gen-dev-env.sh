#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f .env ]; then echo ".env already exists, not overwriting"; exit 1; fi
rnd() { openssl rand -base64 "$1" | tr -d '\n'; }
seed_pw="demo-$(openssl rand -hex 6)"
umask 077
cat > .env <<ENV
POSTGRES_PASSWORD=$(openssl rand -hex 24)
APP_DB_PASSWORD=$(openssl rand -hex 24)
DATA_ENC_KEY=$(rnd 32)
BLIND_INDEX_KEY=$(rnd 32)
WRISTBAND_KEY=$(rnd 32)
ANTHROPIC_API_KEY=
CLAUDE_MODEL=claude-haiku-5-5
APP_PORT=3000
SEED_DEMO=true
SEED_USER_PASSWORD=${seed_pw}
COOKIE_SECURE=false
DEV_DB_PORT=55440
ENV
echo "Created .env. Demo login password for all seeded users: ${seed_pw}"
echo "Add your ANTHROPIC_API_KEY to .env yourself if you want the AI summary."
