#!/bin/sh
# Retry only the archive transfer. A release must never be retried automatically.
set -eu
archive=$1
tag=$2
checksum=$3
: "${DEPLOY_HOST:?Set DEPLOY_HOST}"
: "${DEPLOY_SSH_IDENTITY:=$HOME/.ssh/deploy}"
timeout_seconds=${UPLOAD_TIMEOUT_SECONDS:-120}
retry_delay_seconds=${UPLOAD_RETRY_DELAY_SECONDS:-5}

for attempt in 1 2 3; do
  if timeout --signal=TERM --kill-after=5s "${timeout_seconds}s" ssh -i "$DEPLOY_SSH_IDENTITY" \
    -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    "$DEPLOY_HOST" "upload $tag $checksum" < "$archive"; then
    exit 0
  fi
  if [ "$attempt" -eq 3 ]; then
    echo 'Archive upload failed after 3 attempts.' >&2
    exit 1
  fi
  sleep "$retry_delay_seconds"
done
