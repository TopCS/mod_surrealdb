#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export MODULE_VERSION=$(<VERSION)
export REVISION=${REVISION:-8}
[[ $MODULE_VERSION =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $REVISION =~ ^[1-9][0-9]*$ ]] || exit 2
tag="$MODULE_VERSION-$REVISION"
dest="artifacts/releases/$tag"
matrix=${MATRIX:-packaging/matrix.example}
if [[ -e $dest ]]; then
    echo "$dest exists; increment REVISION or sign the existing packages with scripts/apt-repo.sh" >&2
    exit 1
fi
for crate in surrealdb_ffi cmd/sip-collector; do
    grep -Fxq "version = \"$MODULE_VERSION\"" "$crate/Cargo.toml" || {
        echo "$crate version does not match VERSION" >&2
        exit 1
    }
done
if [[ -n ${SIGNING_KEY:-} ]]; then
    [[ $SIGNING_KEY =~ ^[0-9A-Fa-f]{40,64}$ ]] || exit 2
    gpg --batch --list-secret-keys "$SIGNING_KEY" >/dev/null
fi
mkdir -p artifacts/releases
stage=$(mktemp -d "artifacts/releases/.stage-$tag-XXXXXX")
trap 'echo "Incomplete release: $stage" >&2' ERR
cp "$matrix" "$stage/matrix.txt"
matrix="$stage/matrix.txt"
awk '!/^($|[[:space:]]*#)/ {if(NF!=3 || $3!="source" || seen[$1,$2]++)exit 1; n++} END{if(!n)exit 1}' "$matrix"
commit=$(git rev-parse HEAD)
printf 'version=%s\nrevision=%s\ncommit=%s\n' "$MODULE_VERSION" "$REVISION" "$commit" > "$stage/manifest"
if [[ -n $(git status --porcelain) ]]; then
    echo 'Working tree must be clean to release' >&2
    exit 1
fi
export BUILD_DIR="$PWD/$stage/packages"
scripts/build-matrix.sh "$matrix"
bash tests/test-runtime-matrix.sh "$matrix"

# Generate a throwaway lower version for upgrade tests, never distribute it.
check=$(mktemp -d)
trap 'rm -rf -- "$check"' EXIT
cp -r "$BUILD_DIR" "$check/packages"
MODULE_VERSION="$MODULE_VERSION~test" BUILD_DIR="$check/packages" scripts/build-matrix.sh "$matrix"
BUILD_DIR="$check/packages" bash tests/test-apt.sh

labels=(--label "org.opencontainers.image.version=$MODULE_VERSION" --label "org.opencontainers.image.revision=$commit")
docker build "${labels[@]}" -t "surrealswitch-console:$tag" console
docker build "${labels[@]}" -t "surrealswitch-sip:$tag" cmd/sip-collector
docker save "surrealswitch-console:$tag" "surrealswitch-sip:$tag" | gzip -n > "$stage/images.tar.gz"
mkdir "$stage/examples" "$stage/schema"
cp schema/*.surql "$stage/schema/"
cp examples/*graph.surql "$stage/examples/"
cp compose.yml compose.external.yml compose.sip.yml CHANGELOG.md LICENSE docs/INSTALL.md "$stage/"
mkdir -p "$stage/scripts" "$stage/cmd/simulator" "$stage/console"
cp scripts/init-console.py "$stage/scripts/"
cp cmd/simulator/simulate.py "$stage/cmd/simulator/"
cp console/README.md "$stage/console/"
printf 'CONSOLE_TAG=%s\nSIP_TAG=%s\n' "$tag" "$tag" > "$stage/release.env"
if [[ -n ${SIGNING_KEY:-} ]]; then
    scripts/apt-repo.sh "$BUILD_DIR" "$stage/apt"
else
    echo "No SIGNING_KEY: local candidate only, no distributable APT index."
fi
(
    cd "$stage"
    find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
    sha256sum --quiet -c SHA256SUMS
)
mv -T "$stage" "$dest"
echo "Validated: $dest"
