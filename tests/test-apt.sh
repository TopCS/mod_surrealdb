#!/usr/bin/env bash
# Test two prefix revisions without modifying host apt configuration.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'gpgconf --kill gpg-agent; rm -rf -- "$tmp"' EXIT
export GNUPGHOME="$tmp/gnupg"
mkdir -m 700 "$GNUPGHOME"
gpg --batch --pinentry-mode loopback --passphrase '' --quick-generate-key 'SurrealSwitch temporary package test' ed25519 sign 1d
SIGNING_KEY=$(gpg --batch --with-colons --list-secret-keys | awk -F: '$1=="fpr"{print $10;exit}')
export SIGNING_KEY
scripts/apt-repo.sh "${BUILD_DIR:-artifacts}" "$tmp/apt"
prefix=${FS_PREFIX:-/usr/local/freeswitch}
for folder in "$tmp"/apt/*-prefix-fs*/*; do
    channel=${folder#"$tmp/apt/"}
    suite=${channel%%-*}
    image="mod-surrealdb-sdk:${channel%/*}"
    image=${image/-prefix-fs/-fs}
    mounts=()
    if ! docker image inspect "$image" >/dev/null 2>&1; then
        image="mod-surrealdb-deb:$suite"
        mounts+=(-v "$prefix/lib/pkgconfig:/usr/local/freeswitch/lib/pkgconfig:ro")
    fi
    docker run --rm --network none --entrypoint bash -v "$tmp/apt:/repo:ro" "${mounts[@]}" "$image" -euc '
        echo "deb [signed-by=/repo/surrealswitch.gpg] file:/repo/$1 ./" > /tmp/ss.list
        opts=(-o Dir::Etc::sourcelist=/tmp/ss.list -o Dir::Etc::sourceparts=-)
        apt-get "${opts[@]}" update
        package=freeswitch-mod-surrealdb
        versions=$(apt-cache "${opts[@]}" madison "$package" | awk "{print \$3}")
        old=$(echo "$versions" | tail -1)
        new=$(echo "$versions" | head -1)
        dpkg --compare-versions "$old" lt "$new"
        fs=/usr/local/freeswitch
        pc=$fs/lib/pkgconfig/freeswitch.pc
        if [[ -f $fs/lib/libfreeswitch.so ]]; then
            # Only modify the disposable SDK image, never a mounted host prefix.
            cp "$pc" /tmp/original.pc
            for field in Version: modulesdir=; do
                sed "s|^${field}.*|${field} incompatible|" /tmp/original.pc > "$pc"
                if dpkg -i /repo/"$1"/*_"$new"_*.deb > /tmp/rejected.log 2>&1; then
                    echo "Accepted incompatible $field" >&2
                    exit 1
                fi
                grep "Requires FreeSWITCH" /tmp/rejected.log
                test ! -e "$fs/mod/mod_surrealdb.so"
            done
            cp /tmp/original.pc "$pc"
        fi
        config=$fs/conf/autoload_configs/surrealdb.conf.xml
        mkdir -p "$(dirname "$config")"
        echo "<local/>" > "$config"
        apt-get "${opts[@]}" install -y "$package=$old"
        sha256sum "$fs/mod/mod_surrealdb.so" "$fs/mod/libsurrealdb_ffi.so" "$config" > /tmp/original.sha256
        apt-get "${opts[@]}" install --only-upgrade -y "$package"
        grep -Fxq "<local/>" "$config"
        test "$(dpkg-query -W -f="\${Version}" "$package")" = "$new"
        test -s /usr/local/freeswitch/mod/libsurrealdb_ffi.so
        test -s /usr/local/freeswitch/mod/mod_surrealdb.so
        if [[ -f /usr/local/freeswitch/lib/libfreeswitch.so ]]; then
            LD_LIBRARY_PATH=/usr/local/freeswitch/lib python3 -c \
                "import ctypes; ctypes.CDLL(\"/usr/local/freeswitch/mod/mod_surrealdb.so\")"
        fi
        echo "Upgrade OK: $old -> $new"
        apt-get "${opts[@]}" install --allow-downgrades -y "$package=$old"
        test "$(dpkg-query -W -f="\${Version}" "$package")" = "$old"
        sha256sum -c /tmp/original.sha256
        echo "Rollback OK: $new -> $old"
    ' bash "$channel"
done
