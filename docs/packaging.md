# Docker builds and signed APT channels

From the repository root, with Docker and Bash on Linux. No FreeSWITCH
service, compiler, Rust toolchain or SignalWire credentials are needed on
the build host. Docker can build the SDK for each release. The build never
installs packages into the host. Debian 12 (bookworm) and 13 (trixie)
use Rust 1.96 and Cargo.lock. Native container architecture only. Stretch
is not a supported target for this pipeline.

## Choose a FreeSWITCH SDK

**Automatic upstream release** (source). Leave FS_PREFIX and FS_DEBS unset:

```bash
SUITE=bookworm FS_VERSION=1.10.12 scripts/docker-build-deb.sh
```

Docker fetches the upstream v1.10.12 archive, builds the core and headers
without optional modules and checks the SDK version (1.10.12-release).
The first build needs internet access and disk space for the toolchain.
Docker caches dependency layers across releases and the SDK per suite and
version. The output targets an existing /usr/local/freeswitch installation
with matching metadata, not a distro libfreeswitch1 package. It does not
install the switch. Custom builds may require the exact local SDK instead.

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

With FS_PREFIX or FS_DEBS, FS_VERSION is the exact pkg-config version.
Omit it for automatic detection from the supplied SDK. With no variables
the single-build script still uses the local /usr/local/freeswitch prefix.
Do not relabel an existing SDK. Docker uses a separate Cargo cache volume
per suite. Use trusted sources and trusted SDKs only.

## Matrix

Run the example directly or pass your own matrix file:

```bash
MODULE_VERSION=0.1.0 REVISION=2 JOBS=4 scripts/build-matrix.sh packaging/matrix.example
```

Each automatic row contains just suite, release and source, for example
`bookworm 1.10.12 source`. Use a published numeric release tag without
the v prefix. Other releases may require different build dependencies.
For prefix or apt rows, specify the exact SDK version and add an absolute
SDK directory as the fourth field. Output is under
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
uses only the local signed repository in disposable containers with networking
disabled. It checks installation, upgrade, preservation of local configuration
and rollback to the original library checksums. With the matching Docker SDK
image it also checks rejection of an incompatible version or module path
and dynamically loads the upgraded module. Local prefix tests without the
image only mount the host's pkg-config directory read-only.
The test does not start FreeSWITCH or configure host APT.
`bash tests/test-deb-sdk.sh` exercises the alternative SDK extraction and
dependency pinning with locally repacked fixtures, not a vendor release.
For a runtime smoke test extract a compatible package with dpkg-deb -x
and run the [isolated integration test](operations.md) against its module.

## Runtime matrix

After building the source matrix, run on the same Docker host:

```bash
bash tests/test-runtime-matrix.sh packaging/matrix.example
```

Use a source-only matrix. The script needs dpkg-deb and dpkg on the host.
It selects the highest Debian version per channel from BUILD_DIR (default
artifacts), builds the runtime stage with the matching FreeSWITCH release
and SurrealDB 4.1.6, and installs the package in a disposable container.
Image builds can need network access. The tests run with networking disabled
except loopback, without host services, published ports or a Docker socket.

Each target exercises offline SQLite buffering, switch restart and replay,
CDR and graph links, publication, malformed input, active channel snapshots,
module reload and a database restart while FreeSWITCH continues running.
The three loopback calls produce six legs. These checks do not cover external
SIP trunks, media quality or production load.

## SIPp load and outage test

After building the same packages, run:

```bash
bash tests/test-runtime-matrix.sh packaging/matrix.example stress
```

The stress image adds Debian's sip-tester and mod_sofia. The SIP listener
accepts unauthenticated calls on loopback only inside the isolated container.
SIPp places 100 two-second calls at a target of 10 calls/s with SurrealDB up,
then repeats the workload during a 30-second outage. The database stays down
until the offline workload finishes even if it runs longer. To change the
workload, set CALLS (1..1000 per phase), CPS (1..25), and OUTAGE_SECONDS
(minimum downtime). SIPp caps simultaneous calls at 80.

The console shows SIPp's average rate over the whole run including final
hangups, peak concurrent calls, INVITE-to-200 response p50/p95 in ms,
FreeSWITCH process lifetime peak RSS in MiB, SQLite backlog and seconds from
database restart request until the spool empties. The test requires all calls
to succeed, one CDR with graph links and three events per call in aggregate.
Recovery runs without new calls. This is a local signaling test, not an RTP
benchmark, leak test or sustained capacity estimate.
