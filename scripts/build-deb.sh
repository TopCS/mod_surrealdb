#!/usr/bin/env bash
set -euo pipefail

# Invoked in the target Debian container. Never install into the build host.
source /etc/os-release
suite=$VERSION_CODENAME
arch=$(dpkg --print-architecture)
jobs=${JOBS:-4}
out=${OUT_DIR:-/out}
revision=${REVISION:-1}
version=${MODULE_VERSION:-$(<VERSION)}
[[ $revision =~ ^[1-9][0-9]*$ && $version =~ ^[0-9][a-zA-Z0-9.+~]*$ ]] || exit 2
prefix=OFF
deps="libc6 (>= $(getconf GNU_LIBC_VERSION | cut -d' ' -f2)), libgcc-s1, libsqlite3-0"
if [[ -d /sdk ]]; then
    # Extract the selected runtime/dev pair without executing maintainer scripts.
    declare -A packages
    for deb in /sdk/*.deb; do
        pkg=$(dpkg-deb -f "$deb" Package)
        [[ $pkg == libfreeswitch-dev || $pkg == libfreeswitch1 ]] || continue
        [[ ! -v packages[$pkg] && $(dpkg-deb -f "$deb" Architecture) == "$arch" ]] || exit 2
        packages[$pkg]=$(dpkg-deb -f "$deb" Version)
        dpkg-deb -x "$deb" /
    done
    runtime=${packages[libfreeswitch1]:?missing libfreeswitch1}
    [[ ${packages[libfreeswitch-dev]:?missing libfreeswitch-dev} == "$runtime" ]] || exit 2
    deps+=", libfreeswitch1 (= $runtime)"
    mode=apt
else
    prefix=ON
    export PKG_CONFIG_PATH=/usr/local/freeswitch/lib/pkgconfig
    mode=prefix
fi
fs=$(pkg-config --modversion freeswitch)
[[ $fs =~ ^[0-9][0-9a-zA-Z.+~-]*$ ]] || exit 2
if [[ -n ${FS_VERSION:-} && $FS_VERSION != "$fs" ]]; then
    echo "Expected FreeSWITCH $FS_VERSION; SDK reports $fs" >&2
    exit 2
fi
modules=$(pkg-config --variable=modulesdir freeswitch)
if [[ $prefix == ON ]]; then
    [[ $modules == /usr/local/freeswitch/mod ]] || exit 2
else
    modules=${modules:-/usr/lib/freeswitch/mod}
    [[ $modules == /usr/lib/*/freeswitch/mod || $modules == /usr/lib/freeswitch/mod ]] || exit 2
fi
target="$suite-$mode-fs$fs"
debversion="$version-$revision+deb$VERSION_ID+fs$fs"
dpkg --validate-version "$debversion"
echo "Building $target $debversion for $arch"
build=$(mktemp -d)
cargo build --manifest-path surrealdb_ffi/Cargo.toml --release --no-default-features --features real --locked -j "$jobs"
ffi="$CARGO_TARGET_DIR/release"
python3 -c 'import ctypes,sys; lib=ctypes.CDLL(sys.argv[1]); assert lib.surreal_is_stub()==0; lib.surreal_publish_buffered' "$ffi/libsurrealdb_ffi.so"
cmake -S . -B "$build" -DCMAKE_BUILD_TYPE=Release -DENABLE_LOCAL="$prefix" \
    -DFS_MOD_DIR="$modules" -DFFI_HINT_DIR="$ffi" -DBUNDLE_FFI=ON -DWITH_EVENT_SPOOL=ON \
    -DDEB_PREFIX_SDK="$prefix" -DDEB_TARGET="$target" -DDEB_VERSION="$debversion" -DDEB_DEPENDS="$deps"
cmake --build "$build" --target package -j "$jobs"
deb=("$build"/*.deb)
dpkg-deb -x "${deb[0]}" "$build/check"
dir="$build/check$modules"
test -s "$dir/libsurrealdb_ffi.so"
readelf -d "$dir/mod_surrealdb.so" | grep -F '[$ORIGIN]'
readelf -d "$dir/mod_surrealdb.so" | grep -F '[libsurrealdb_ffi.so]'
dest="$out/$target/$arch"
mkdir -p "$dest"
install -m 0644 "${deb[0]}" "$dest/"
if [[ -n ${BUILD_OWNER:-} ]]; then
    chown "$BUILD_OWNER" "$out/$target" "$dest" "$dest/$(basename "${deb[0]}")"
fi
dpkg-deb -f "${deb[0]}" Package Version Architecture Depends
echo "Artifact: $target/$arch/$(basename "${deb[0]}")"
