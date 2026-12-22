#!/bin/sh
set -eu

: "${PORT:=8080}"
: "${UPLOADS_DIR:=/app/uploads}"
export PORT UPLOADS_DIR

# Fall back to the release generated during the Docker build so each manual
# deployment is reported under its own release.
if [ -z "${SENTRY_RELEASE:-}" ] && [ -f .sentry-release ]; then
  SENTRY_RELEASE="$(cat .sentry-release)"
  export SENTRY_RELEASE
fi

if [ "$#" -eq 0 ]; then
  set -- node --enable-source-maps dist/main.js
fi

if [ ! -d "$UPLOADS_DIR" ]; then
  echo "Creating uploads directory: $UPLOADS_DIR"
  mkdir -p "$UPLOADS_DIR"
fi

if [ ! -w "$UPLOADS_DIR" ]; then
  echo "Error: uploads directory is not writable by uid $(id -u): $UPLOADS_DIR" >&2
  exit 1
fi

exec "$@"
