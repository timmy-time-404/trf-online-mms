#!/bin/sh
# Release or roll back the app on the VPS. Used by GitHub Actions and by humans.
#
#   deploy/release.sh release <tag> <path/to/release.tar.gz>
#   deploy/release.sh rollback <previous-tag>
#
# release: backup DB -> replace source -> build images -> migrate -> restart -> health check.
# rollback: restart the previous images. Migrations are forward-only, so roll back only
# to a release whose code works with the current schema.
set -eu

ROOT=${TRF_ROOT:-/opt/trf-dev/foundation}
BACKUPS=${TRF_BACKUPS:-/opt/trf-dev/backups}
cd "$ROOT"

action=${1:-}
tag=${2:-}
case "$tag" in
  ''|*[!A-Za-z0-9._-]*) echo "Invalid release tag." >&2; exit 2 ;;
esac
# Persisted host state and the CLI tag are authoritative, not a caller's stale Compose override.
unset RELEASE_TAG

BASE="docker compose --env-file deploy/.env -f deploy/compose.yaml"
FULL="$BASE -f deploy/compose.auth.yaml -f deploy/compose.domain.yaml"

readiness() {
  for _ in $(seq 1 "${TRF_READY_ATTEMPTS:-30}"); do
    if curl -fsS --connect-timeout 2 --max-time 3 "https://$(grep '^APP_DOMAIN=' deploy/.env | cut -d= -f2)/api/health/ready" >/dev/null 2>&1; then
      echo "Runtime database readiness passed."; return 0
    fi
    sleep "${TRF_READY_DELAY:-2}"
  done
  echo "Runtime database readiness failed after ${TRF_READY_ATTEMPTS:-30} attempts; check API/database logs and grants." >&2; return 1
}

set_tag() { sed -i "s/^RELEASE_TAG=.*/RELEASE_TAG=$1/" deploy/.env; }

clear_source() {
  # ROOT is a dedicated checkout; mutable host state is kept outside the release source.
  for path in ./* ./.[!.]* ./..?*; do
    [ -e "$path" ] || [ -L "$path" ] || continue
    case "$path" in ./deploy|./.env|./.git|./.dev|./node_modules) continue ;; esac
    rm -rf -- "$path" || return 1
  done
  for path in deploy/* deploy/.[!.]* deploy/..?*; do
    [ -e "$path" ] || [ -L "$path" ] || continue
    case "$path" in deploy/.env|deploy/secrets) continue ;; esac
    rm -rf -- "$path" || return 1
  done
}

restore_previous() {
  trap - EXIT HUP INT TERM
  echo "Release $tag failed during $phase; restoring $previous. Database migrations are forward-only." >&2
  if [ "$source_replaced" = true ]; then
    if ! clear_source || ! tar -xzf "$source_backup"; then
      echo "Source recovery failed. Keep the current containers running; restore source from $source_backup before any Compose command." >&2
      exit 1
    fi
  fi
  if ! set_tag "$previous"; then
    echo "Could not restore RELEASE_TAG; operator intervention is required before running Compose." >&2
    exit 1
  fi
  if [ "$activation_attempted" = true ]; then
    if ! $FULL up -d --wait --wait-timeout 180 --no-build --pull never || ! $FULL restart public-gateway; then
      echo "Previous containers could not be restored; operator intervention is required." >&2
    fi
  fi
  if ! readiness; then
    echo "Previous image also failed readiness; operator intervention is required." >&2
  fi
  if [ "$schema_may_have_changed" = true ]; then
    echo "Migration/provisioning may have changed the database. Do not automatically restore the dump. Verify schema compatibility and follow docs/runbook.md before retrying." >&2
  fi
  echo "Previous source: $source_backup; database backup: $database_backup" >&2
  rm -rf -- "$stage"
  exit 1
}

restore_rollback() {
  trap - EXIT HUP INT TERM
  echo "Rollback to $tag failed; restoring $previous. Database migrations are forward-only." >&2
  if ! set_tag "$previous"; then
    echo "Could not restore RELEASE_TAG; operator intervention is required before running Compose." >&2
    exit 1
  fi
  if ! $FULL up -d --wait --wait-timeout 180 --no-build --pull never || ! readiness; then
    echo "Previous runtime could not be restored; operator intervention is required. Check running containers and RELEASE_TAG before retrying." >&2
  fi
  exit 1
}

case "$action" in
  release)
    archive=${3:-}
    [ -f "$archive" ] || { echo "Release archive not found." >&2; exit 2; }
    archive=$(cd "$(dirname "$archive")" && pwd -P)/$(basename "$archive")
    previous=$(grep '^RELEASE_TAG=' deploy/.env | cut -d= -f2)
    case "$previous" in ''|*[!A-Za-z0-9._-]*) echo "Invalid previous release tag." >&2; exit 2 ;; esac
    [ "$tag" != "$previous" ] || { echo "Release tag must be new; do not overwrite rollback images." >&2; exit 2; }
    umask 077
    mkdir -p "$BACKUPS" && chmod 700 "$BACKUPS"
    BACKUPS=$(cd "$BACKUPS" && pwd -P)
    case "$BACKUPS/" in "$(pwd -P)/"*) echo "Backups must be outside the source root." >&2; exit 2 ;; esac
    database_backup="$BACKUPS/pre-$tag-$(date +%Y%m%d%H%M%S).dump"
    $BASE exec -T db pg_dump -U trf_owner -d trf -Fc > "$database_backup"
    source_backup=$(mktemp "$BACKUPS/source-$previous-XXXXXX.tar.gz")
    tar --exclude='./deploy/.env' --exclude='./deploy/secrets' --exclude='./.env' \
      --exclude='./.git' --exclude='./.dev' --exclude='node_modules' -czf "$source_backup" .
    stage=$(mktemp -d "$BACKUPS/stage-$tag-XXXXXX")
    phase=extraction source_replaced=false activation_attempted=false schema_may_have_changed=false
    trap 'status=$?; if [ "$status" -ne 0 ]; then restore_previous; else rm -rf -- "$stage"; fi' EXIT
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM
    tar --exclude='deploy/.env' --exclude='deploy/secrets' --exclude='.env' --exclude='.git' \
      --exclude='.dev' --exclude='node_modules' -xzf "$archive" -C "$stage"
    for required in apps packages db deploy/compose.yaml deploy/compose.auth.yaml deploy/compose.domain.yaml deploy/init-secrets.sh; do
      [ -e "$stage/$required" ] || { echo "Release archive is missing $required." >&2; exit 1; }
    done
    # The public gateway bind-mounts this file and runs with "admin off", so a new version
    # is only picked up by restarting the container (see below).
    caddy_before=$(sha256sum deploy/Caddyfile.domain 2>/dev/null || true)
    phase=source source_replaced=true
    clear_source
    cp -a "$stage/." .
    caddy_after=$(sha256sum deploy/Caddyfile.domain 2>/dev/null || true)
    sh deploy/init-secrets.sh >/dev/null
    phase=build
    RELEASE_TAG="$tag" $FULL build
    phase=migration schema_may_have_changed=true
    RELEASE_TAG="$tag" $BASE run --rm db-tools
    phase=provisioning
    RELEASE_TAG="$tag" $BASE run --rm db-tools node dist/db/provision-runtime.js
    phase=activation activation_attempted=true
    set_tag "$tag"
    $FULL up -d --wait --wait-timeout 180
    readiness
    # "up -d" keeps the gateway running when only the mounted Caddyfile changed.
    if [ "$caddy_before" != "$caddy_after" ]; then
      echo "Caddyfile.domain changed; restarting the public gateway."
      phase=gateway
      $FULL restart public-gateway
      readiness
    fi
    # Keep the last five dumps.
    ls -1t "$BACKUPS"/pre-*.dump 2>/dev/null | tail -n +6 | xargs -r rm -f
    echo "Released $tag (previous: $previous)."
    ;;
  rollback)
    docker image inspect "trf-api:$tag" >/dev/null 2>&1 || { echo "No images for $tag." >&2; exit 2; }
    docker image inspect "trf-web:$tag" >/dev/null 2>&1 || { echo "No web image for $tag." >&2; exit 2; }
    previous=$(grep '^RELEASE_TAG=' deploy/.env | cut -d= -f2)
    case "$previous" in ''|*[!A-Za-z0-9._-]*) echo "Invalid previous release tag." >&2; exit 2 ;; esac
    trap 'status=$?; if [ "$status" -ne 0 ]; then restore_rollback; fi' EXIT
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM
    set_tag "$tag"
    $FULL up -d --wait --wait-timeout 180 --no-build --pull never
    readiness
    trap - EXIT HUP INT TERM
    echo "Rolled back to $tag."
    ;;
  *)
    echo "Usage: deploy/release.sh release <tag> <archive> | rollback <tag>" >&2; exit 2 ;;
esac
