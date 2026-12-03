#!/bin/sh
# Exercise the release decision path with disposable commands and files only.
set -eu
repo=$(pwd -P)
test -f "$repo/deploy/release.sh" || { echo 'Run from the repository root.' >&2; exit 2; }
mkdir -p "$repo/.dev"
test_dir=$(mktemp -d "$repo/.dev/release-test-XXXXXX")
cleanup() {
  resolved=$(cd "$test_dir" && pwd -P)
  case "$resolved" in "$repo"/.dev/release-test-*) rm -rf -- "$resolved" ;; *) echo 'Refusing unsafe cleanup.' >&2; exit 2 ;; esac
}
trap cleanup EXIT
mkdir -p "$test_dir/foundation/deploy" "$test_dir/backups" "$test_dir/bin"
printf 'RELEASE_TAG=old\nAPP_DOMAIN=example.invalid\n' > "$test_dir/foundation/deploy/.env"
printf 'original\n' > "$test_dir/foundation/deploy/Caddyfile.domain"
printf '#!/bin/sh\nexit 0\n' > "$test_dir/foundation/deploy/init-secrets.sh"
: > "$test_dir/archive.tar.gz"

cat > "$test_dir/bin/docker" <<'EOF'
#!/bin/sh
printf 'docker %s\n' "$*" >> "$TEST_LOG"
case "$*" in *'exec -T db pg_dump'*) printf 'disposable dump\n' ;; esac
case "$*" in
  *'up -d --wait'*)
    if test "${DOCKER_FAIL_NEW_UP:-0}" = 1 && grep -q '^RELEASE_TAG=new$' deploy/.env; then exit 1; fi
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
if test "${CURL_MODE:-ok}" = fail || { test "${CURL_FAIL_AFTER:-0}" -gt 0 && test "$count" -gt "$CURL_FAIL_AFTER"; }; then exit 22; fi
exit 0
EOF
cat > "$test_dir/bin/tar" <<'EOF'
#!/bin/sh
printf 'tar %s\n' "$*" >> "$TEST_LOG"
if test "${TAR_CHANGE_CADDY:-0}" = 1; then printf 'changed\n' > deploy/Caddyfile.domain; fi
exit 0
EOF
printf '#!/bin/sh\nexit 0\n' > "$test_dir/bin/sleep"
chmod +x "$test_dir/bin/"*
export TEST_DIR="$test_dir" TEST_LOG="$test_dir/commands.log"
export TRF_READY_ATTEMPTS=3 TRF_READY_DELAY=0
PATH="$test_dir/bin:$PATH"; export PATH

reset_case() {
  printf 'RELEASE_TAG=old\nAPP_DOMAIN=example.invalid\n' > "$test_dir/foundation/deploy/.env"
  printf 'original\n' > "$test_dir/foundation/deploy/Caddyfile.domain"
  rm -f "$test_dir/count" "$TEST_LOG" "$test_dir/output"
}
run_release() {
  if TRF_ROOT="$test_dir/foundation" TRF_BACKUPS="$test_dir/backups" \
    sh "$repo/deploy/release.sh" release new "$test_dir/archive.tar.gz" > "$test_dir/output" 2>&1; then return 0; else return "$?"; fi
}

reset_case
run_release
grep -q 'Released new' "$test_dir/output"
grep -q '^RELEASE_TAG=new$' "$test_dir/foundation/deploy/.env"
grep -q '/api/health/ready' "$TEST_LOG"

reset_case
export CURL_MODE=fail
if run_release; then echo 'Failed readiness accepted a release.' >&2; exit 1; fi
if grep -q 'Released new' "$test_dir/output"; then exit 1; fi
grep -q '^RELEASE_TAG=old$' "$test_dir/foundation/deploy/.env"
grep -q 'restoring old' "$test_dir/output"
test "$(grep -c 'up -d --wait' "$TEST_LOG")" -eq 2
test "$(cat "$test_dir/count")" -eq 6
unset CURL_MODE

reset_case
export DOCKER_FAIL_NEW_UP=1
if run_release; then echo 'Failed Compose startup accepted a release.' >&2; exit 1; fi
grep -q '^RELEASE_TAG=old$' "$test_dir/foundation/deploy/.env"
test "$(grep -c 'up -d --wait' "$TEST_LOG")" -eq 2
if grep -q 'Released new' "$test_dir/output"; then exit 1; fi
unset DOCKER_FAIL_NEW_UP

reset_case
export TAR_CHANGE_CADDY=1 CURL_FAIL_AFTER=1
if run_release; then echo 'Failed post-restart readiness accepted a release.' >&2; exit 1; fi
grep -q 'restart public-gateway' "$TEST_LOG"
grep -q '^RELEASE_TAG=old$' "$test_dir/foundation/deploy/.env"
if grep -q 'Released new' "$test_dir/output"; then exit 1; fi
unset TAR_CHANGE_CADDY CURL_FAIL_AFTER

reset_case
export CURL_MODE=fail
if TRF_ROOT="$test_dir/foundation" TRF_BACKUPS="$test_dir/backups" \
  sh "$repo/deploy/release.sh" rollback old > "$test_dir/output" 2>&1; then
  echo 'Failed readiness accepted a rollback.' >&2; exit 1
fi
if grep -q 'Rolled back' "$test_dir/output"; then exit 1; fi
unset CURL_MODE

echo 'Disposable release readiness and rollback tests passed.'
