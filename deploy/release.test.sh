#!/bin/sh
# Exercise release failures with real disposable archives and stubbed external services.
set -eu
# CI exports its own build tag; it must not override the release script's persisted tag.
RELEASE_TAG=stale-parent-tag; export RELEASE_TAG
repo=$(pwd -P)
test -f "$repo/deploy/release.sh" || { echo 'Run from the repository root.' >&2; exit 2; }
mkdir -p "$repo/.dev"
test_dir=$(mktemp -d "$repo/.dev/release-test-XXXXXX")
cleanup() {
  resolved=$(cd "$test_dir" && pwd -P)
  case "$resolved" in "$repo"/.dev/release-test-*) rm -rf -- "$resolved" ;; *) echo 'Refusing unsafe cleanup.' >&2; exit 2 ;; esac
}
trap cleanup EXIT
mkdir -p "$test_dir/payload/deploy/secrets" "$test_dir/bin" "$test_dir/backups"
for path in apps packages db; do mkdir -p "$test_dir/payload/$path"; done
printf 'new\n' > "$test_dir/payload/apps/source-marker"
printf 'new\n' > "$test_dir/payload/apps/new-only"
printf 'original\n' > "$test_dir/payload/deploy/Caddyfile.domain"
printf '#!/bin/sh\nexit 0\n' > "$test_dir/payload/deploy/init-secrets.sh"
for file in compose.yaml compose.auth.yaml compose.domain.yaml; do printf 'new config\n' > "$test_dir/payload/deploy/$file"; done
# An archive must never replace host configuration or credentials.
printf 'RELEASE_TAG=intruder\n' > "$test_dir/payload/deploy/.env"
printf 'intruder\n' > "$test_dir/payload/deploy/secrets/retained"
REAL_TAR=$(command -v tar); export REAL_TAR
"$REAL_TAR" -czf "$test_dir/archive.tar.gz" -C "$test_dir/payload" .

cat > "$test_dir/bin/docker" <<'EOF'
#!/bin/sh
tag=${RELEASE_TAG:-$(sed -n 's/^RELEASE_TAG=//p' deploy/.env)}
printf 'docker tag=%s %s\n' "$tag" "$*" >> "$TEST_LOG"
case "$*" in *'exec -T db pg_dump'*) printf 'disposable dump\n' ;; esac
case "$*" in
  'image inspect trf-api:old') test "${MISSING_API_IMAGE:-0}" != 1 || exit 1 ;;
  'image inspect trf-web:old') test "${MISSING_WEB_IMAGE:-0}" != 1 || exit 1 ;;
esac
if test "$tag" = new; then
  case "$*" in
    *' build') test "${FAIL_STAGE:-}" != build || exit 1 ;;
    *'run --rm db-tools node dist/db/provision-runtime.js') test "${FAIL_STAGE:-}" != provision || exit 1 ;;
    *'run --rm db-tools') test "${FAIL_STAGE:-}" != migrate || exit 1 ;;
  esac
fi
case "$*" in
  *'up -d --wait'*)
    if test "${DOCKER_FAIL_NEW_UP:-0}" = 1 && test "$tag" = new; then exit 1; fi
    if test "${DOCKER_FAIL_OLD_UP:-0}" = 1 && test "$tag" = old; then exit 1; fi
    if test "${DOCKER_FAIL_CURRENT_UP:-0}" = 1 && test "$tag" = current; then exit 1; fi
    printf '%s\n' "$tag" > "$TEST_DIR/runtime-tag"
    ;;
esac
exit 0
EOF
cat > "$test_dir/bin/curl" <<'EOF'
#!/bin/sh
printf 'curl %s\n' "$*" >> "$TEST_LOG"
case "$*" in *'/api/health/ready'*) ;; *) exit 2 ;; esac
count=0
test ! -f "$TEST_DIR/count" || count=$(cat "$TEST_DIR/count")
count=$((count + 1))
printf '%s\n' "$count" > "$TEST_DIR/count"
if test "${CURL_MODE:-ok}" = fail || { test -n "${CURL_FAIL_FOR_TAG:-}" && test "$CURL_FAIL_FOR_TAG" = "$(sed -n 's/^RELEASE_TAG=//p' deploy/.env)"; } || { test "${CURL_FAIL_AFTER:-0}" -gt 0 && test "$count" -gt "$CURL_FAIL_AFTER"; }; then exit 22; fi
exit 0
EOF
cat > "$test_dir/bin/tar" <<'EOF'
#!/bin/sh
printf 'tar %s\n' "$*" >> "$TEST_LOG"
"$REAL_TAR" "$@" || exit "$?"
case "$*" in
  *'-xzf '*'/archive.tar.gz '*)
    test "${FAIL_STAGE:-}" != extract || exit 1
    if test "${TAR_CHANGE_CADDY:-0}" = 1; then
      while test "$#" -gt 0; do
        if test "$1" = -C; then shift; printf 'changed\n' > "$1/deploy/Caddyfile.domain"; break; fi
        shift
      done
    fi
    ;;
esac
EOF
printf '#!/bin/sh\nexit 0\n' > "$test_dir/bin/sleep"
chmod +x "$test_dir/bin/"*
export TEST_DIR="$test_dir" TEST_LOG="$test_dir/commands.log"
export TRF_READY_ATTEMPTS=3 TRF_READY_DELAY=0
PATH="$test_dir/bin:$PATH"; export PATH

reset_case() {
  rm -rf -- "$test_dir/foundation"
  mkdir -p "$test_dir/foundation/deploy/secrets" "$test_dir/foundation/apps" "$test_dir/foundation/packages" "$test_dir/foundation/db"
  printf 'RELEASE_TAG=old\nAPP_DOMAIN=example.invalid\n' > "$test_dir/foundation/deploy/.env"
  printf 'private retained\n' > "$test_dir/foundation/deploy/secrets/retained"
  printf 'original\n' > "$test_dir/foundation/deploy/Caddyfile.domain"
  printf 'old config\n' > "$test_dir/foundation/deploy/compose.yaml"
  printf 'old\n' > "$test_dir/foundation/apps/source-marker"
  printf 'old\n' > "$test_dir/foundation/apps/obsolete"
  printf 'old\n' > "$test_dir/runtime-tag"
  rm -f "$test_dir/count" "$TEST_LOG" "$test_dir/output"
}
run_release() {
  if TRF_ROOT="$test_dir/foundation" TRF_BACKUPS="$test_dir/backups" \
    sh "$repo/deploy/release.sh" release new "$test_dir/archive.tar.gz" > "$test_dir/output" 2>&1; then return 0; else return "$?"; fi
}
assert_restored() {
  grep -q '^RELEASE_TAG=old$' "$test_dir/foundation/deploy/.env"
  grep -q '^old$' "$test_dir/foundation/apps/source-marker"
  grep -q '^old config$' "$test_dir/foundation/deploy/compose.yaml"
  test -f "$test_dir/foundation/apps/obsolete"
  test ! -e "$test_dir/foundation/apps/new-only"
  grep -q '^old$' "$test_dir/runtime-tag"
  grep -q '^private retained$' "$test_dir/foundation/deploy/secrets/retained"
  grep -q 'restoring old' "$test_dir/output"
  if grep -q 'Released new' "$test_dir/output"; then return 1; fi
  test -n "$(find "$test_dir/backups" -name 'source-old-*.tar.gz' -print -quit)"
}

reset_case
run_release
grep -q 'Released new' "$test_dir/output"
grep -q '^RELEASE_TAG=new$' "$test_dir/foundation/deploy/.env"
grep -q '^new$' "$test_dir/foundation/apps/source-marker"
grep -q '^private retained$' "$test_dir/foundation/deploy/secrets/retained"
test ! -e "$test_dir/foundation/apps/obsolete"

for FAIL_STAGE in extract build migrate provision; do
  export FAIL_STAGE
  reset_case
  if run_release; then echo "$FAIL_STAGE incorrectly accepted a release." >&2; exit 1; fi
  assert_restored
  case "$FAIL_STAGE" in migrate|provision) grep -q 'Do not automatically restore the dump' "$test_dir/output" ;; esac
done
unset FAIL_STAGE

reset_case
export CURL_MODE=fail
if run_release; then echo 'Failed readiness accepted a release.' >&2; exit 1; fi
assert_restored
grep -q 'operator intervention' "$test_dir/output"
unset CURL_MODE

reset_case
export DOCKER_FAIL_NEW_UP=1
if run_release; then echo 'Failed Compose startup accepted a release.' >&2; exit 1; fi
assert_restored
unset DOCKER_FAIL_NEW_UP

reset_case
export DOCKER_FAIL_NEW_UP=1 DOCKER_FAIL_OLD_UP=1
if run_release; then exit 1; fi
assert_restored
grep -q 'operator intervention' "$test_dir/output"
unset DOCKER_FAIL_NEW_UP DOCKER_FAIL_OLD_UP

reset_case
export TAR_CHANGE_CADDY=1 CURL_FAIL_AFTER=1
if run_release; then echo 'Failed post-restart readiness accepted a release.' >&2; exit 1; fi
assert_restored
grep -q 'restart public-gateway' "$TEST_LOG"
grep -q '^original$' "$test_dir/foundation/deploy/Caddyfile.domain"
unset TAR_CHANGE_CADDY CURL_FAIL_AFTER

reset_case
export CURL_MODE=fail
if TRF_ROOT="$test_dir/foundation" TRF_BACKUPS="$test_dir/backups" \
  sh "$repo/deploy/release.sh" rollback old > "$test_dir/output" 2>&1; then
  echo 'Failed readiness accepted a rollback.' >&2; exit 1
fi
if grep -q 'Rolled back' "$test_dir/output"; then exit 1; fi
unset CURL_MODE

prepare_rollback() {
  reset_case
  printf 'RELEASE_TAG=current\nAPP_DOMAIN=example.invalid\n' > "$test_dir/foundation/deploy/.env"
  printf 'current\n' > "$test_dir/runtime-tag"
}
run_rollback() {
  if TRF_ROOT="$test_dir/foundation" TRF_BACKUPS="$test_dir/backups" \
    sh "$repo/deploy/release.sh" rollback old > "$test_dir/output" 2>&1; then return 0; else return "$?"; fi
}
assert_rollback_restored() {
  grep -q '^RELEASE_TAG=current$' "$test_dir/foundation/deploy/.env"
  grep -q '^current$' "$test_dir/runtime-tag"
  if grep -q 'Rolled back to old' "$test_dir/output"; then return 1; fi
}

prepare_rollback
run_rollback
grep -q '^RELEASE_TAG=old$' "$test_dir/foundation/deploy/.env"
grep -q '^old$' "$test_dir/runtime-tag"
grep -q 'Rolled back to old' "$test_dir/output"

for missing in API WEB; do
  prepare_rollback
  if test "$missing" = API; then MISSING_API_IMAGE=1; export MISSING_API_IMAGE
  else MISSING_WEB_IMAGE=1; export MISSING_WEB_IMAGE; fi
  if run_rollback; then echo "Missing $missing image accepted." >&2; exit 1; fi
  assert_rollback_restored
  unset MISSING_API_IMAGE MISSING_WEB_IMAGE
done

prepare_rollback
DOCKER_FAIL_OLD_UP=1; export DOCKER_FAIL_OLD_UP
if run_rollback; then echo 'Failed rollback startup accepted.' >&2; exit 1; fi
assert_rollback_restored
grep -q 'restoring current' "$test_dir/output"
unset DOCKER_FAIL_OLD_UP

prepare_rollback
CURL_FAIL_FOR_TAG=old; export CURL_FAIL_FOR_TAG
if run_rollback; then echo 'Failed rollback readiness accepted.' >&2; exit 1; fi
assert_rollback_restored
grep -q 'restoring current' "$test_dir/output"
unset CURL_FAIL_FOR_TAG

prepare_rollback
DOCKER_FAIL_OLD_UP=1 DOCKER_FAIL_CURRENT_UP=1; export DOCKER_FAIL_OLD_UP DOCKER_FAIL_CURRENT_UP
if run_rollback; then echo 'Failed rollback recovery accepted.' >&2; exit 1; fi
assert_rollback_restored
grep -q 'operator intervention' "$test_dir/output"
unset DOCKER_FAIL_OLD_UP DOCKER_FAIL_CURRENT_UP

echo 'Disposable release failure recovery, readiness and rollback tests passed.'
