#!/usr/bin/env bash
set -euo pipefail

# Lines: Debian suite, exact pkg-config version, SDK kind, absolute SDK path.
matrix=${1:?usage: build-matrix.sh matrix.txt}
while read -r suite version kind path || [[ -n $suite ]]; do
    [[ -z $suite || $suite == \#* ]] && continue
    [[ $path == /* && -d $path ]] || { echo "Invalid SDK path: $path" >&2; exit 2; }
    (
        unset FS_PREFIX FS_DEBS
        case "$kind" in
            prefix) export FS_PREFIX="$path";;
            apt) export FS_DEBS="$path";;
            *) echo "Invalid SDK type $kind" >&2; exit 2;;
        esac
        export SUITE="$suite" FS_VERSION="$version"
        "$(dirname "$0")/docker-build-deb.sh"
    )
done < "$matrix"
