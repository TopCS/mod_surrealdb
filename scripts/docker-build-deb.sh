#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
suite=${SUITE:-bookworm}
case "$suite" in bookworm|trixie) ;; *) echo "Use bookworm or trixie" >&2; exit 2;; esac
image=${IMAGE_NAME:-mod-surrealdb-deb:$suite}
sdk_image=
out=${BUILD_DIR:-artifacts}
mkdir -p "$out"
args=(--rm -v "$PWD:/src:ro" -v "$(realpath "$out"):/out" -v "ss-cargo-$suite:/work"
      -e CARGO_HOME=/work/cargo -e CARGO_TARGET_DIR=/work/target
      -e "BUILD_OWNER=$(id -u):$(id -g)" -e FS_VERSION -e MODULE_VERSION -e REVISION -e JOBS)
if [[ -n ${FS_DEBS:-} ]]; then
    [[ -d $FS_DEBS && -z ${FS_PREFIX:-} ]] || { echo "Choose one SDK" >&2; exit 2; }
    args+=(-v "$(realpath "$FS_DEBS"):/sdk:ro")
elif [[ -z ${FS_PREFIX:-} && -n ${FS_VERSION:-} ]]; then
    [[ $FS_VERSION =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || {
        echo "Use a release like FS_VERSION=1.10.12 or supply FS_PREFIX for custom builds" >&2
        exit 2
    }
    sdk_image="mod-surrealdb-sdk:$suite-fs$FS_VERSION-release"
else
    prefix=${FS_PREFIX:-/usr/local/freeswitch}
    # Mount only build inputs, never the switch configuration or recordings.
    for dir in include lib; do
        [[ -d "$prefix/$dir" ]] || { echo "Missing $prefix/$dir" >&2; exit 2; }
        args+=(-v "$(realpath "$prefix/$dir"):/usr/local/freeswitch/$dir:ro")
    done
fi
docker build -t "$image" --build-arg SUITE="$suite" - < Dockerfile.debian
if [[ -n ${sdk_image:-} ]]; then
    docker build -t "$sdk_image" --build-arg BASE="$image" --build-arg FS_VERSION="$FS_VERSION" \
        --build-arg JOBS="${JOBS:-4}" - < Dockerfile.freeswitch
    image=$sdk_image
    export FS_VERSION="$FS_VERSION-release"
fi
docker run "${args[@]}" "$image"

