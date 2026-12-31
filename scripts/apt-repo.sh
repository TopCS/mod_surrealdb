#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
artifacts=$(realpath "${1:-artifacts}")
repo=$(realpath -m "${2:-build/apt}")
key=${SIGNING_KEY:?Set SIGNING_KEY to the fingerprint of the repository signing key}
[[ $key =~ ^[0-9A-Fa-f]{40,64}$ ]] || { echo "Use a full fingerprint" >&2; exit 2; }
mkdir -p "$repo"
gpg --batch --export-options export-minimal --export "$key" > "$repo/surrealswitch.gpg"
test -s "$repo/surrealswitch.gpg"
shopt -s nullglob
packages=("$artifacts"/*/*/freeswitch-mod-surrealdb_*.deb)
(( ${#packages[@]} )) || { echo "No packages under $artifacts" >&2; exit 1; }
declare -A channels
for deb in "${packages[@]}"; do
    channel=$(dirname "${deb#"$artifacts"/}")
    [[ $(dpkg-deb -f "$deb" Package) == freeswitch-mod-surrealdb ]]
    [[ $(dpkg-deb -f "$deb" Architecture) == "${channel##*/}" ]]
    dest="$repo/$channel"
    mkdir -p "$dest"
    if [[ -e "$dest/${deb##*/}" ]]; then
        cmp "$deb" "$dest/${deb##*/}" || { echo "Package version reused: bump REVISION" >&2; exit 1; }
    else
        install -m 0644 "$deb" "$dest/"
    fi
    channels[$channel]=1
done
for channel in "${!channels[@]}"; do
    (
        cd "$repo/$channel"
        dpkg-scanpackages --multiversion . /dev/null > Packages
        gzip -n -9c Packages > Packages.gz
        apt-ftparchive -o APT::FTPArchive::Release::Origin=SurrealSwitch \
            -o APT::FTPArchive::Release::Label="$channel" release . > Release.new
        mv Release.new Release
        gpg --batch --yes --local-user "$key" --clearsign --output InRelease Release
        gpg --batch --yes --local-user "$key" --armor --detach-sign --output Release.gpg Release
        gpgv --keyring "$repo/surrealswitch.gpg" InRelease
        echo "Indexed $channel"
    )
done
