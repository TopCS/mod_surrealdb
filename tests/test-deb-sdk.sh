#!/usr/bin/env bash
# Exercise the packaged SDK path using a disposable repack of the local SDK.
set -euo pipefail
cd "$(dirname "$0")/.."
prefix=${FS_PREFIX:-/usr/local/freeswitch}
unset FS_PREFIX
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
arch=$(dpkg --print-architecture)
mkdir -p "$temp/sdk" "$temp/dev/usr/lib/pkgconfig" "$temp/runtime/usr/lib"
cp -a "$prefix/include" "$temp/dev/usr/"
cp -a "$prefix"/lib/libfreeswitch.so* "$temp/runtime/usr/lib/"
sed 's|/usr/local/freeswitch|/usr|g; s|^modulesdir=.*|modulesdir=/usr/lib/freeswitch/mod|' \
    "$prefix/lib/pkgconfig/freeswitch.pc" > "$temp/dev/usr/lib/pkgconfig/freeswitch.pc"
fixture() {
    mkdir "$temp/$1/DEBIAN"
    printf 'Package: %s\nVersion: 1.0-1\nArchitecture: %s\nMaintainer: Test <test@example.org>\nDescription: Local SDK test fixture\n' \
        "$2" "$arch" > "$temp/$1/DEBIAN/control"
    dpkg-deb --build --root-owner-group "$temp/$1" "$temp/sdk/$2.deb"
}
fixture dev libfreeswitch-dev
fixture runtime libfreeswitch1
FS_DEBS="$temp/sdk" BUILD_DIR="$temp/output" scripts/docker-build-deb.sh
dpkg-deb -f "$temp"/output/*/*/*.deb Depends | grep -F 'libfreeswitch1 (= 1.0-1)'
