#!/bin/sh
# Forced command for the GitHub Actions deploy key (see docs/deployment.md).
# Upload is retryable; release and rollback are deliberately called only once.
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
exec 9>"$incoming/.lock"
flock -n 9 || { echo 'Another deployment is running.' >&2; exit 1; }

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
      cat > "$archive"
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
      [ -f "$path" ] || { echo 'Verified archive not found.' >&2; exit 1; }
      [ "$(sha256sum "$path" | cut -d' ' -f1)" = "$checksum" ] || { echo 'Stored archive checksum mismatch.' >&2; exit 1; }
      sh /opt/trf-dev/foundation/deploy/release.sh release "$tag" "$path"
      rm -f "$path"
    fi
    ;;
  rollback)
    [ "$#" -eq 2 ] || { echo 'Expected rollback tag.' >&2; exit 2; }
    sh /opt/trf-dev/foundation/deploy/release.sh rollback "$tag"
    ;;
  *)
    echo 'Only upload <tag> <checksum>, release <tag> <checksum>, and rollback <tag> are allowed.' >&2
    exit 2
    ;;
esac
