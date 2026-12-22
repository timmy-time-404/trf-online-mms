#!/bin/sh
# Run one ci-entry.sh command on the VPS. ssh exits with 255 only when the connection itself
# failed, so only that is retried: ci-entry.sh waits for a release that is still running and
# reports its result instead of starting it again.
set -eu
command=$1
: "${DEPLOY_HOST:?Set DEPLOY_HOST}"
: "${DEPLOY_SSH_IDENTITY:=$HOME/.ssh/deploy}"

for attempt in 1 2 3 4 5; do
  status=0
  ssh -i "$DEPLOY_SSH_IDENTITY" -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    "$DEPLOY_HOST" "$command" || status=$?
  [ "$status" -eq 255 ] || exit "$status"
  echo "SSH connection failed (attempt $attempt of 5)." >&2
  [ "$attempt" -eq 5 ] || sleep "${REMOTE_RETRY_DELAY_SECONDS:-15}"
done
exit 255
