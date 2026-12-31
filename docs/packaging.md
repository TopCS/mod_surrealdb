# Docker builds and signed APT channels

From the repository root, with Docker and Bash on Linux. No FreeSWITCH
service, compiler, Rust toolchain or SignalWire credentials are needed on
the build host. Supply an SDK for each desired target. The build never
installs packages into the host. Debian 12 (bookworm) and 13 (trixie)
use Rust 1.96 and Cargo.lock. Native container architecture only. Stretch
is not a supported target for this pipeline.

## Choose a FreeSWITCH SDK

**Source installation** (prefix). Supply a copy of the target's include/
and lib/ trees with lib/pkgconfig/freeswitch.pc, built for the target
architecture. Only these two SDK directories are mounted read-only.
The prefix inside the SDK must be /usr/local/freeswitch. The package checks
the installed .pc version before unpacking and installs under its mod/.
A version check is not a guarantee of matching ABI; use the exact target SDK.

```bash
SUITE=bookworm FS_PREFIX=/usr/local/freeswitch FS_VERSION=1.10.13-dev \
  MODULE_VERSION=0.1.0 REVISION=1 scripts/docker-build-deb.sh
```

**Package installation** (apt). Place one trusted libfreeswitch1 and one
libfreeswitch-dev .deb of matching architecture and identical Debian version
in a directory. Do not mix distributions. The builder extracts them in an
ephemeral container, without running their installation scripts. It pins the
generated package dependency to that exact libfreeswitch1 version. Additional
SDK-specific build dependencies may need to be added to Dockerfile.debian.

```bash
SUITE=bookworm FS_DEBS=/opt/sdk/bookworm/1.10.12 FS_VERSION=1.10.12 \
  REVISION=1 scripts/docker-build-deb.sh
```

FS_VERSION is the exact pkg-config version, not a download request. It can
be omitted for a single build to detect the version from the supplied SDK.
For another FreeSWITCH release, supply the corresponding headers and library.
Do not relabel an existing SDK. Docker uses a separate Cargo cache volume
per suite. Use trusted sources and trusted SDKs only.

## Matrix

Copy packaging/matrix.example to a local file, edit paths and versions and run:

```bash
MODULE_VERSION=0.1.0 REVISION=2 JOBS=4 scripts/build-matrix.sh packaging/matrix.example
```

Each row specifies suite, pkg-config version, prefix or apt, and an absolute
SDK directory. Output is under
`artifacts/<suite>-<mode>-fs<version>/<architecture>/` (override BUILD_DIR).
Increment REVISION for every modified build, including new runtime package
revisions with the same pkg-config version. Never replace a published version.
Use one channel per host. Do not mix prefix and apt packages. The package
contains mod_surrealdb.so and the matching real libsurrealdb_ffi.so with
$ORIGIN lookup, SQLite spool support, build metadata, license and an example
configuration. It does not install FreeSWITCH, the web console or the server.

## Install locally

Inspect the package first, back up any manually installed copies, then
install the single matching file with `sudo apt install ./path/to/package.deb`.
For a new installation review
/usr/share/doc/freeswitch-mod-surrealdb/examples/surrealdb.conf.xml and
configure the active autoload directory. Existing configuration is not replaced.
The package does not restart FreeSWITCH. Schedule a controlled restart after
an upgrade so that both libraries are loaded together. Check the module and
publish a test record before restoring traffic.

## Publish and update

On a trusted signing host install apt-utils, dpkg-dev, gnupg and gpgv.
Use an existing repository signing key and its full fingerprint. Never put
the private key inside the build container or served repository.

```bash
SIGNING_KEY=YOUR_FULL_FINGERPRINT scripts/apt-repo.sh artifacts build/apt
```

Replace the placeholder before running. Sign into a private staging directory.
The script keeps previous packages, refuses different content with the same
filename, and emits Packages, Packages.gz, Release, Release.gpg and InRelease
per channel. Publish the entire staged tree atomically over HTTPS. Distribute
surrealswitch.gpg through a trusted channel, verify its fingerprint independently,
and install it readable by _apt at /etc/apt/keyrings/surrealswitch.gpg.
Example /etc/apt/sources.list.d/surrealswitch.list:

```text
deb [signed-by=/etc/apt/keyrings/surrealswitch.gpg] https://apt.example.org/bookworm-prefix-fs1.10.13-dev/amd64/ ./
```

Replace the example host and channel. Run `sudo apt update`, check
`apt-cache policy freeswitch-mod-surrealdb`, then use
`sudo apt install freeswitch-mod-surrealdb`. Subsequent upgrades use
`sudo apt install --only-upgrade freeswitch-mod-surrealdb` after refreshing
the index. When changing FreeSWITCH version switch channels and plan the
matching runtime and module upgrade together. Keep the prior packages available
for rollback.

## Checks

After generating two revisions for the example matrix, run
`bash tests/test-apt.sh`. It generates a temporary test signing key and
uses only the local signed repository to install and upgrade in disposable
containers. It does not start FreeSWITCH or configure host APT.
`bash tests/test-deb-sdk.sh` exercises the alternative SDK extraction and
dependency pinning with locally repacked fixtures, not a vendor release.
For a runtime smoke test extract a compatible package with dpkg-deb -x
and run the [isolated integration test](operations.md) against its module.
