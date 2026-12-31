#!/usr/bin/env bash
set -euo pipefail

# Lines: Debian suite, exact version, SDK kind, optional local SDK path.
matrix=${1:?usage: build-matrix.sh matrix.txt}
while read -r suite version kind path || [[ -n $suite ]]; do
    [[ -z $suite || $suite == \#* ]] && continue
    if [[ $kind != source && ( $path != /* || ! -d $path ) ]]; then
        echo "Invalid SDK path: $path" >&2
        exit 2
    fi
    (
        unset FS_PREFIX FS_DEBS
        case "$kind" in
            source) [[ -n $version && -z $path ]] || { echo "Expected: suite version source" >&2; exit 2; };;
            prefix) export FS_PREFIX="$path";;
            apt) export FS_DEBS="$path";;
            *) echo "Invalid SDK type $kind" >&2; exit 2;;
        esac
        export SUITE="$suite" FS_VERSION="$version"
        "$(dirname "$0")/docker-build-deb.sh"
    )
done < "$matrix"
