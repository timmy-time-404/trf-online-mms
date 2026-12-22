#!/bin/sh
# Forced command for the GitHub Actions deploy key (see docs/deployment.md).
# The caller may lose its connection at any moment and call again: an upload can be repeated,
# and one uploaded archive is released at most once.
set -eu
set -f
set -- ${SSH_ORIGINAL_COMMAND:-}
action=${1:-}
tag=${2:-}
case "$tag" in
  ''|*[!A-Za-z0-9._-]*) echo 'Invalid release tag.' >&2; exit 2 ;;
esac

incoming=/opt/trf-dev/backups/incoming
mkdir -p "$incoming"
# Keep upload, release and rollback from running concurrently, even across SSH sessions.
# A repeated release call waits here for the first one and then reports its result.
[ "$action" = upload ] && lock_seconds=50 || lock_seconds=900
exec 9>"$incoming/.lock"
flock -w "${TRF_LOCK_SECONDS:-$lock_seconds}" 9 || { echo 'Another deployment is running.' >&2; exit 1; }

# Log to a file, not to the SSH connection: a dropped connection must not interrupt a release.
log="$incoming/last-release.log"
run_logged() {
  status=0
  sh /opt/trf-dev/foundation/deploy/release.sh "$@" > "$log" 2>&1 < /dev/null || status=$?
}

case "$action" in
  upload|release)
    [ "$#" -eq 3 ] || { echo 'Expected tag and SHA-256 checksum.' >&2; exit 2; }
    checksum=$3
    case "$checksum" in *[!0-9a-f]*) echo 'Invalid checksum.' >&2; exit 2 ;; esac
    [ "${#checksum}" -eq 64 ] || { echo 'Invalid checksum.' >&2; exit 2; }
    path="$incoming/$tag-$checksum.tar.gz"
    if [ "$action" = upload ]; then
      archive=$(mktemp "$incoming/.upload-XXXXXX")
      trap 'rm -f "$archive"' EXIT
      trap 'exit 129' HUP
      trap 'exit 130' INT
      trap 'exit 143' TERM
      # sshd does not notice a vanished client, so a stalled upload would hold the lock forever.
      timeout "${TRF_UPLOAD_SECONDS:-45}" cat > "$archive" || { echo 'Upload stalled.' >&2; exit 1; }
      actual=$(sha256sum "$archive" | cut -d' ' -f1)
      [ "$actual" = "$checksum" ] || { echo 'Archive checksum mismatch.' >&2; exit 1; }
      if [ -f "$path" ]; then
        [ "$(sha256sum "$path" | cut -d' ' -f1)" = "$checksum" ] || { echo 'Stored archive checksum mismatch.' >&2; exit 1; }
      else
        mv "$archive" "$path"
      fi
      echo "Archive $tag received and verified."
    else
      # The SSH acknowledgement may be lost after a completed release. Never run it twice.
      current=$(grep '^RELEASE_TAG=' /opt/trf-dev/foundation/deploy/.env | cut -d= -f2)
      [ "$current" != "$tag" ] || { echo "Release $tag already active."; exit 0; }
      if [ ! -f "$path" ]; then
        [ ! -f "$log" ] || cat "$log"
        echo "No unused archive for $tag: upload it first. If its release failed, see the log above." >&2
        exit 1
      fi
      [ "$(sha256sum "$path" | cut -d' ' -f1)" = "$checksum" ] || { echo 'Stored archive checksum mismatch.' >&2; exit 1; }
      used="$incoming/.release.tar.gz"
      mv "$path" "$used"
      run_logged release "$tag" "$used"
      rm -f "$used"
      cat "$log"
      exit "$status"
    fi
    ;;
  rollback)
    [ "$#" -eq 2 ] || { echo 'Expected rollback tag.' >&2; exit 2; }
    run_logged rollback "$tag"
    cat "$log"
    exit "$status"
    ;;
  *)
    echo 'Only upload <tag> <checksum>, release <tag> <checksum>, and rollback <tag> are allowed.' >&2
    exit 2
    ;;
esac
