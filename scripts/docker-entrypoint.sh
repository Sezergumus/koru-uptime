#!/bin/sh
set -eu

if [ "${1:-}" = "serve" ] && [ -n "${KORU_ADMIN_PASSWORD:-}" ]; then
  node /app/dist/cli/index.js setup --data-dir "${KORU_DATA_DIR:-/data}" --if-missing
fi

exec node /app/dist/cli/index.js "$@"
