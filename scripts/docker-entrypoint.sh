#!/bin/sh
set -eu

data_dir="${KORU_DATA_DIR:-/data}"

if [ "${1:-}" = "serve" ] || [ "${1:-}" = "run" ]; then
  node /usr/local/lib/docker-release-lock.mjs "$data_dir"
fi

if [ "${1:-}" = "serve" ] && [ -n "${KORU_ADMIN_PASSWORD:-}" ]; then
  node /app/dist/cli/index.js setup --data-dir "$data_dir" --if-missing
fi

exec node /app/dist/cli/index.js "$@"
