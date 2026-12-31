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
    docker run --rm --entrypoint bash -v "$tmp/apt:/repo:ro" \
        -v "$prefix/lib/pkgconfig:/usr/local/freeswitch/lib/pkgconfig:ro" \
        "mod-surrealdb-deb:$suite" -euc '
        echo "deb [signed-by=/repo/surrealswitch.gpg] file:/repo/$1 ./" > /tmp/ss.list
        opts=(-o Dir::Etc::sourcelist=/tmp/ss.list -o Dir::Etc::sourceparts=-)
        apt-get "${opts[@]}" update
        package=freeswitch-mod-surrealdb
        versions=$(apt-cache "${opts[@]}" madison "$package" | awk "{print \$3}")
        old=$(echo "$versions" | tail -1)
        new=$(echo "$versions" | head -1)
        dpkg --compare-versions "$old" lt "$new"
        apt-get "${opts[@]}" install -y "$package=$old"
        apt-get "${opts[@]}" install --only-upgrade -y "$package"
        test "$(dpkg-query -W -f="\${Version}" "$package")" = "$new"
        test -s /usr/local/freeswitch/mod/libsurrealdb_ffi.so
        test -s /usr/local/freeswitch/mod/mod_surrealdb.so
        echo "Upgrade OK: $old -> $new"
    ' bash "$channel"
done
