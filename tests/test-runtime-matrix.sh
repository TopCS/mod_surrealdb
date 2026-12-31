#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
matrix=${1:-packaging/matrix.example}
mode=${2:-runtime}
[[ $mode == runtime || $mode == stress || $mode == hep ]] || exit 2
if [[ $mode == hep ]]; then
    docker build -t surrealswitch-sip:local cmd/sip-collector
fi
tested=0
while read -r suite version kind extra || [[ -n $suite ]]; do
    [[ -z $suite || $suite == \#* ]] && continue
    [[ $kind == source && -z $extra && $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 2
    target="$suite-prefix-fs$version-release"
    arch=$(docker run --rm --network none --entrypoint dpkg "mod-surrealdb-deb:$suite" --print-architecture)
    latest=
    for file in "${BUILD_DIR:-artifacts}/$target/$arch"/freeswitch-mod-surrealdb_*.deb; do
        [[ -f $file ]] || { echo "Build $target first" >&2; exit 1; }
        candidate=$(dpkg-deb -f "$file" Version)
        if [[ -z $latest ]] || dpkg --compare-versions "$candidate" gt "$latest"; then
            latest=$candidate
            package=$(realpath "$file")
        fi
    done
    image="ss-$mode:$suite-$version"
    docker build --target "$mode" -t "$image" --build-arg BASE="mod-surrealdb-deb:$suite" \
        --build-arg FS_VERSION="$version" --build-arg JOBS="${JOBS:-4}" - < Dockerfile.freeswitch
    docker run --rm --network none -v "$PWD:/src:ro" -v "$package:/module.deb:ro" \
        -e FS_TEST_LOCAL_DB=1 -e TEST_MODE="$mode" -e CPS -e CALLS -e OUTAGE_SECONDS "$image" -ec '
        dpkg -i /module.deb
        python3 -Bu tests/test_freeswitch.py /usr/local/freeswitch/mod/mod_surrealdb.so
    '
    echo "$mode OK: $target $latest"
    ((tested+=1))
done < "$matrix"
((tested > 0))
