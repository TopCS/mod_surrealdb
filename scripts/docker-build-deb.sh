#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
suite=${SUITE:-bookworm}
case "$suite" in bookworm|trixie) ;; *) echo "Use bookworm or trixie" >&2; exit 2;; esac
image=${IMAGE_NAME:-mod-surrealdb-deb:$suite}
out=${BUILD_DIR:-artifacts}
mkdir -p "$out"
args=(--rm -v "$PWD:/src:ro" -v "$(realpath "$out"):/out" -v "ss-cargo-$suite:/work"
      -e CARGO_HOME=/work/cargo -e CARGO_TARGET_DIR=/work/target
      -e "BUILD_OWNER=$(id -u):$(id -g)" -e FS_VERSION -e MODULE_VERSION -e REVISION -e JOBS)
if [[ -n ${FS_DEBS:-} ]]; then
    [[ -d $FS_DEBS && -z ${FS_PREFIX:-} ]] || { echo "Choose one SDK" >&2; exit 2; }
    args+=(-v "$(realpath "$FS_DEBS"):/sdk:ro")
else
    prefix=${FS_PREFIX:-/usr/local/freeswitch}
    # Mount only build inputs, never the switch configuration or recordings.
    for dir in include lib; do
        [[ -d "$prefix/$dir" ]] || { echo "Missing $prefix/$dir" >&2; exit 2; }
        args+=(-v "$(realpath "$prefix/$dir"):/usr/local/freeswitch/$dir:ro")
    done
fi
docker build -t "$image" --build-arg SUITE="$suite" - < Dockerfile.debian
docker run "${args[@]}" "$image"

