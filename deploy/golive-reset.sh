#!/bin/sh
# One-time switch from UAT data to an empty production database (owner decision Q8b).
# DESTROYS every TRF, user, employee, document and log row. Run it once, at go-live:
#
#   sudo BOOTSTRAP_ADMIN_EMAIL=admin@example.com sh deploy/golive-reset.sh --confirm=<today, YYYY-MM-DD>
#
# Steps: verified dump of the current database -> stop the API -> drop and recreate the
# database -> migrations -> runtime login -> empty document store -> roster patterns and
# the first SUPER_ADMIN (deploy/secrets/superadmin-credentials.json) -> start -> readiness.
# Undo: restore the dump printed below (docs/deployment.md, "Backup offsite").
set -eu

ROOT=${TRF_ROOT:-/opt/trf-dev/foundation}
BACKUPS=${TRF_BACKUPS:-/opt/trf-dev/backups}
ENV_FILE=${TRF_ENV_FILE:-deploy/.env}
OVERLAYS=${TRF_OVERLAYS:--f deploy/compose.auth.yaml -f deploy/compose.domain.yaml}
cd "$ROOT"

[ "${1:-}" = "--confirm=$(date +%Y-%m-%d)" ] || {
  echo "This deletes all application data. Re-run with --confirm=$(date +%Y-%m-%d) to proceed." >&2; exit 2; }
: "${BOOTSTRAP_ADMIN_EMAIL:?Set BOOTSTRAP_ADMIN_EMAIL for the first SUPER_ADMIN.}"
[ ! -e deploy/secrets/superadmin-credentials.json ] || {
  echo "deploy/secrets/superadmin-credentials.json exists from an earlier run; remove it first." >&2; exit 2; }

BASE="docker compose --env-file $ENV_FILE -f deploy/compose.yaml"
FULL="$BASE $OVERLAYS"

mkdir -p "$BACKUPS" && chmod 700 "$BACKUPS"
dump="$BACKUPS/pre-golive-$(date +%Y%m%d%H%M).dump"
$BASE exec -T db pg_dump -U trf_owner -d trf -Fc > "$dump"
$BASE exec -T db pg_restore -l < "$dump" > /dev/null
echo "Saved and verified the current database: $dump"

$FULL stop api gateway
$BASE exec -T db dropdb -U trf_owner --force trf
$BASE exec -T db createdb -U trf_owner trf
$BASE run --rm db-tools
$BASE run --rm db-tools node dist/db/provision-runtime.js
$BASE run --rm --no-deps --entrypoint sh api -c 'find /data/documents -mindepth 1 -delete'
$BASE run --rm -e BOOTSTRAP_ADMIN_EMAIL="$BOOTSTRAP_ADMIN_EMAIL" \
  -e BOOTSTRAP_CREDENTIALS_FILE=/run/seed/superadmin-credentials.json db-tools node dist/db/bootstrap-production.js
$FULL up -d --wait --wait-timeout 180

for _ in $(seq 1 30); do
  if $FULL exec -T api node -e "fetch('http://127.0.0.1:3000/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"; then
    echo "Production database ready. First login: sudo cat $ROOT/deploy/secrets/superadmin-credentials.json"
    echo "Next: the go-live checklist in docs/deployment.md."
    exit 0
  fi
  sleep 2
done
echo "API is not ready after the reset; check: sudo journalctl CONTAINER_NAME=trf-dev-api-1 --since '10 min ago'" >&2
exit 1
