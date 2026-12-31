# mod_surrealdb — SurrealDB 4.1 module for FreeSWITCH

## Description

mod_surrealdb connects FreeSWITCH to SurrealDB 4.1.6. It publishes switch events and call detail records (CDRs) via a Rust FFI client and can consume commands via LIVE queries. Authentication supports user/password or a JWT token.

## Why SurrealDB for FreeSWITCH?

Traditional telephony architectures typically rely on multiple specialized technologies: relational databases for Call Detail Records (CDRs), message brokers for event distribution, document databases for unstructured metadata, and external analytics platforms for reporting and correlation.

While effective, this approach introduces additional infrastructure, synchronization requirements, operational complexity, and data duplication.

**mod_surrealdb brings FreeSWITCH closer to a unified, real-time, multi-model data architecture.**

SurrealDB combines document storage, relational capabilities, graph relationships, real-time subscriptions, and vector search within a single database engine, making it a particularly compelling choice for modern communications platforms.

### A natural fit for telephony

Telephony is inherently event-driven, interconnected, and time-sensitive. A phone call is not simply a database row. It is a sequence of events involving multiple participants, channels, bridges, transfers, gateways, and potentially external services.

SurrealDB provides the building blocks to represent these interactions naturally.

| SurrealDB capability | FreeSWITCH application |
|---|---|
| Document database | Native storage of FreeSWITCH JSON events |
| Graph database | Call correlation, bridges, transfers and participant relationships |
| Real-time subscriptions | Live monitoring and asynchronous command execution |
| SurrealQL | Advanced telephony queries and data correlation |
| Database events | Automatic graph construction and data enrichment |
| Flexible schemas | Custom channel variables and evolving SIP metadata |
| Transactions | Consistent updates across related records |
| Vector search | Semantic search across transcriptions and conversations |
| Fine-grained permissions | Multi-tenant communications platforms |

### From Call Detail Records to Conversation Graphs

Traditional CDR systems describe calls as isolated records. Reconstructing a complete conversation often requires complex SQL joins, application-level correlation, and custom processing logic.

With SurrealDB, a conversation can be represented as a graph of interconnected entities.

```mermaid
graph LR
    A["Caller 100"] -->|originated| L1["A-Leg"]
    L1 -->|bridged| L2["B-Leg"]
    L2 -->|dialed| B["Agent 200"]
    L1 -->|transfer| T["Transfer"]
    L1 -->|bridged| L3["C-Leg"]
    L3 -->|dialed| C["Agent 300"]
    CALL["Conversation"] --> L1
    CALL --> L2
    CALL --> L3
```

This representation enables applications to answer questions such as:

- Which participants were involved in a conversation?
- How many transfers occurred during a call?
- Which agents handled a particular customer?
- What was the complete sequence of bridges?
- Which numbers exhibit unusual calling patterns?
- How are different conversations related?

Instead of reconstructing relationships every time data is queried, the database can persist and expose those relationships directly.

See the [Conversation Graph guide](docs/cdr-graph.md) for setup, example queries and correlation limits.

### Beyond traditional CDR storage

mod_surrealdb is designed to provide a foundation for applications that extend beyond conventional telephony reporting:

- Real-time contact center dashboards.
- Call journey visualization.
- Distributed FreeSWITCH monitoring.
- Fraud detection and relationship analysis.
- AI-powered voice agents.
- Conversation intelligence and semantic search.
- Automated telephony workflows.
- CRM and customer interaction history.
- Intelligent routing and decision support.

Some of these capabilities require additional application logic or external AI services; the module provides the underlying telephony data integration.

### A simpler architecture

```mermaid
graph TD
    FS1["FreeSWITCH Node 1"] --> MOD1["mod_surrealdb"]
    FS2["FreeSWITCH Node 2"] --> MOD2["mod_surrealdb"]

    MOD1 <-->|WebSocket| DB[("SurrealDB")]
    MOD2 <-->|WebSocket| DB

    DB --> DASH["Real-time Dashboards"]
    DB --> CRM["CRM / ERP"]
    DB --> AI["AI & Voice Agents"]
    DB --> BI["Analytics & Reporting"]
    DB --> GRAPH["Conversation Graph"]
    DB --> AUTO["Automation"]
```

By integrating directly with SurrealDB, FreeSWITCH can publish events and CDRs, consume commands, and participate in a shared data architecture without necessarily requiring separate middleware for each use case.

The module uses a Rust-based FFI client, asynchronous event publishing, bounded queues, and configurable backpressure to minimize interference with FreeSWITCH's core telephony operations.

### Designed for the AI era

Modern communications platforms increasingly combine traditional telephony with speech recognition, large language models, conversational agents, and automated decision-making.

SurrealDB's multi-model architecture makes it possible to connect structured telephony data with unstructured conversational content, vector embeddings, and business entities.

A call can become part of a broader knowledge graph connecting customers, conversations, transcripts, recordings, agents, products, and outcomes.

**The goal is to turn telephony data into actionable knowledge, not just historical records.**

## Overview

- Publishes FreeSWITCH events and CDRs into SurrealDB 4.1 via a Rust FFI helper.
- Buildable outside the FreeSWITCH source tree using system headers (libfreeswitch-dev).
- Commands can run in the module or via the standalone Rust worker in `cmd/surreal_commands_worker`.
- WebSocket transport: host:port or ws:// for plain connections; wss:// or https:// for TLS.
- Writes bind JSON as data and report statement errors. Reads use the SDK JSON writer and fail on insufficient output space.
- Command consumers claim only records still marked 'new' before dispatching them.

## Upgrading from 3.x

- Target server: SurrealDB 4.1.6. The module does not upgrade the server or migrate existing data.
- Follow the server upgrade guide at https://surrealdb.com/docs before switching production data.
- Rebuild the real FFI library and the worker with their respective Cargo.lock files. Test publish and LIVE against your target server before deployment.

## SurrealSwitch Console deployment

The FreeSWITCH module ships as a Debian package. The console runs separately
as a locally built Docker image. Choose [standalone with persistent SurrealDB
or an external database](console/README.md#docker-deployment). Neither mode
installs a web service inside FreeSWITCH.

## Real-time development lab

The [real-time schema and traffic simulator](docs/realtime.md) run independently
of FreeSWITCH. Test live channels, bridges, read-only subscriptions and completed
conversation graphs against a disposable SurrealDB instance.
See [Incident Center and Relationship Intelligence](console/README.md#incident-center-and-relationship-intelligence)
and [optional SIP Ladder](console/README.md#optional-sip-ladder).
The [SurrealSwitch Console](console/README.md) runs separately from FreeSWITCH
and connects directly to SurrealDB using a read-only viewer account. Overview
and Live calls track current activity. Graph Explorer queries historical CDRs
on demand, from aggregate number pairs to individual conversation timelines.
Number Intelligence profiles an exact extension or number. Conversation Replay
reconstructs the recorded channel and bridge sequence without playing audio.

### SurrealSwitch Console preview

![Traffic Analytics with simulated calls](docs/screenshots/analytics.png)

[Overview](docs/screenshots/overview.png) · [Voice Quality](docs/screenshots/quality.png) · [Network Topology](docs/screenshots/topology.png)

See the [console release candidate and operations guide](docs/operations.md)
for metrics, schema updates, optional offline buffering, reconciliation,
retention, deployment and test coverage. Screenshots use synthetic traffic.

## Build

- Prereqs: `libfreeswitch-dev`, `pkg-config`, `cmake`, Rust toolchain (for the FFI helper).
  - Both Rust clients pin SurrealDB SDK `4.1.6`. Tested with Rust `1.96.1`.
- Build FFI (stub by default): `cd surrealdb_ffi && cargo build --release`
  - Real client (4.1): `cargo build --locked --release --no-default-features --features real`
- Build module (CMake):
  - `cmake -S . -B build -DCMAKE_BUILD_TYPE=Release`
  - `cmake --build build -j`
- Install module: `sudo cmake --install build` (installs to your FreeSWITCH modules dir).
- Install or refresh the FFI library after rebuilding it: `sudo scripts/install-ffi.sh`.
  FreeSWITCH loads `mod_surrealdb.so` and `libsurrealdb_ffi.so` together; stale copies can cause undefined symbol errors at module load.

## Local release

From a clean checkout run `./scripts/release.sh`. The current defaults
are VERSION 0.1.0 and REVISION 8. Set REVISION to a higher integer for a
new build, and MATRIX to a source-only matrix file to change targets.
Requires Bash, Git, Docker with BuildKit, GNU core tools, dpkg-dev,
apt-utils, gnupg and gpgv. No hosted CI or publishing step is involved.

Output: `artifacts/releases/0.1.0-8/` with packages, checksums, Docker
image archive, Compose files, schemas, [installation guide](docs/INSTALL.md)
and [changelog](CHANGELOG.md). Packages are runtime tested and exercised
through a temporary signed APT repository. Both Docker builds run unit tests.
Set SIGNING_KEY to an existing full GPG signing fingerprint to also prepare
the distribution repository. Without it, sign the candidate later with
`SIGNING_KEY=YOUR_FINGERPRINT scripts/apt-repo.sh artifacts/releases/0.1.0-8/packages build/apt`.
See [APT staging and updates](docs/packaging.md) to retain earlier versions.

## Docker

Build a matched module and real Rust FFI as a single Debian package:

```bash
SUITE=bookworm FS_VERSION=1.10.12 REVISION=1 scripts/docker-build-deb.sh
REVISION=2 scripts/build-matrix.sh packaging/matrix.example
bash tests/test-runtime-matrix.sh packaging/matrix.example
# Optional local SIPp load and database outage test
bash tests/test-runtime-matrix.sh packaging/matrix.example stress
```

With just a release number, Docker downloads the upstream tag and builds and
caches the FreeSWITCH SDK. No host FreeSWITCH installation is required.
Debian 12 and 13, custom source prefixes and packaged SDKs are supported.
See [Docker builds and signed APT channels](docs/packaging.md) before installation.

## Configuration

- Copy or edit `conf/autoload_configs/surrealdb.conf.xml` (typically `/etc/freeswitch/autoload_configs/`).
- Core settings:
  - `url` host:port of SurrealDB (no scheme), e.g. `127.0.0.1:8000`.
  - `namespace` and `database`, plus either `user`/`pass` or `token`.
  - `connect-on-load` to open the connection at module load.
- Event sink (FreeSWITCH -> SurrealDB):
  - `enable-events=true`, `event-table=fs_events`, `event-filter=SWITCH_EVENT_ALL` (or a comma list).
  - Optional backpressure: `send-queue-size`, `circuit-breaker-ms`.
- CDR sink:
  - `enable-cdr=true`, `cdr-table=fs_cdr`.
  - Optional call graph: see `docs/cdr-graph.md` and `examples/cdr_graph.surql`.
  - For A/B legs, bridge history and transfers, also install `examples/call_graph.surql`
    and set `enable-call-graph=true`. No generic event subscription is needed.

## Commands (SurrealDB -> FreeSWITCH)

- For embedded LIVE commands, set `enable-commands` to true and configure `command-table` with the real FFI client. Alternatively, run the worker below. Restrict command-table writes to trusted users: they can execute FreeSWITCH commands.
- Sample worker: `cmd/surreal_commands_worker` (Rust, connects via WS and runs `fs_cli -x ...`).
  - Build: `cd cmd/surreal_commands_worker && cargo build --release`
  - Run: `SURREALDB_USER=root SURREALDB_PASS=root cmd/surreal_commands_worker/target/release/surreal_commands_worker --url 127.0.0.1:8000 --ns test --db test --table fs_commands`
- Table schema is flexible; worker expects rows with at least `status='new'` and an `action`:
  - `api`: `cmd`, optional `args`
  - `originate`: `args` (full originate string)
  - `hangup`: `uuid`, optional `cause`
  - `bridge`: `uuid_a`, `uuid_b`
  - `playback`: `uuid`, `file`, optional `legs` (aleg|bleg|both)
- Example inserts:
  - `CREATE fs_commands SET action='api', cmd='status', status='new';`
  - `CREATE fs_commands SET action='api', cmd='show', args='calls count', status='new';`
  - `CREATE fs_commands SET action='originate', args='{sofia/gateway/gw1/15551234567} &park', status='new';`
  - `CREATE fs_commands SET action='hangup', uuid='UUID', status='new';`

## CLI

- Worker binary: `cmd/surreal_commands_worker/target/release/surreal_commands_worker`.
- Flags: `--url`, `--ns`, `--db`, `--table`, `--fs-cli`, `--poll-ms` (or env vars below).
- Env vars: `SURREALDB_URL`, `SURREALDB_NS`, `SURREALDB_DB`, `SURREALDB_USER`, `SURREALDB_PASS`, `SURREALDB_TOKEN`, `COMMANDS_TABLE`, `FS_CLI`, `POLL_MS`.
- Examples:
  - `SURREALDB_USER=root SURREALDB_PASS=root surreal_commands_worker --url 127.0.0.1:8000 --ns test --db test --table fs_commands`
  - `SURREALDB_TOKEN=... surreal_commands_worker --url 127.0.0.1:8000 --ns test --db test --table fs_commands`
- The worker invokes `fs_cli -x` under the hood. If FreeSWITCH’s event socket is not at the default host/port/password, point `--fs-cli` to a wrapper script that adds `-H/-P/-p`.

## Docs

- See the `docs/` folder for more details:
  - `docs/quickstart.md` — quick setup and testing.
  - `docs/BUILD.md` — build, install, and packaging notes.
  - `docs/commands.md` — commands table format and worker behavior.

## Troubleshooting

- fs_cli connection errors (e.g., `Error Connecting []`): ensure FreeSWITCH event socket is reachable for `fs_cli -x status`. If you need non-default host/port/password, point the worker to a wrapper script via `--fs-cli` that adds `-H/-P/-p`.
- SurrealDB WS connect errors: pass host:port (no scheme). Server must expose WS /rpc on that port.
- FFI not found: module loads in no-op mode and logs a warning. Build the FFI and reinstall the module.
- Undefined symbol while loading `mod_surrealdb`: rebuild and reinstall both the module and `libsurrealdb_ffi.so`. The module and FFI library must come from compatible builds.

## Development

- Coding style: tabs, K&R braces, public symbols prefixed `mod_surrealdb_`.
- Tests (when added): `make check` or project-specific test targets.
- Security: do not hardcode credentials; support env vars (e.g., `SURREALDB_URL`, `SURREALDB_NS`, `SURREALDB_DB`, `SURREALDB_AUTH`).

## License

- MIT. See `LICENSE` for details.
