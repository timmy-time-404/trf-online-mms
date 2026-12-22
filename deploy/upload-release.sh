#!/bin/sh
# Upload the archive, retrying on a slow or dropped connection. Keep the timeout above the
# server-side limit in ci-entry.sh, so the next attempt finds the lock free.
set -eu
archive=$1
tag=$2
checksum=$3
: "${DEPLOY_HOST:?Set DEPLOY_HOST}"
: "${DEPLOY_SSH_IDENTITY:=$HOME/.ssh/deploy}"
timeout_seconds=${UPLOAD_TIMEOUT_SECONDS:-60}
retry_delay_seconds=${UPLOAD_RETRY_DELAY_SECONDS:-15}

for attempt in 1 2 3 4 5; do
  if timeout --signal=TERM --kill-after=5s "${timeout_seconds}s" ssh -i "$DEPLOY_SSH_IDENTITY" \
    -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    "$DEPLOY_HOST" "upload $tag $checksum" < "$archive"; then
    exit 0
  fi
  if [ "$attempt" -eq 5 ]; then
    echo 'Archive upload failed after 5 attempts.' >&2
    exit 1
  fi
  sleep "$retry_delay_seconds"
done
