# SurrealSwitch Console 0.1.0-rc.1

This is a release candidate, not a production certification. The static
console uses the record account described in [the lab guide](realtime.md).
The native connector and its matching real Rust FFI ship separately.

## Upgrade and deploy

1. Back up the database and review any local schema customizations. Install
   [the graph scripts](cdr-graph.md) and apply schema/realtime.surql and
   schema/history.surql in the intended database. These scripts replace
   fs_realtime and fs_project_history. Existing CDRs are not backfilled.
2. Build the [real FFI and module](BUILD.md) and deploy both together.
   Enable CDRs, the graph and the [event filter](realtime.md). Verify with
   a test call before admitting traffic. No automatic changes are made to
   the running switch. Do not mix libraries from different builds.
3. Build the [static console](../console/README.md) with Node 24, npm ci and
   npm run build. Serve console/dist over HTTPS; use wss:// for the database.
   A release archive can be produced with
   `tar -C console/dist -czf /tmp/surrealswitch-console-0.1.0-rc.1.tar.gz .`.
   No database credentials are required at build time.
4. To roll back, restore the previous static directory, schema and matched
   native libraries. Drain any spool before disabling it.

## Reports

Voice Quality and Traffic Analytics use completed legs in the selected
end-time window and the immediately preceding equal interval. The browser
refuses to compute partial comparisons over more than 20,000 legs across
both periods before gateway filtering. Refresh explicitly. CSV exports the
current filtered period, including phone numbers. Handle as sensitive data.

- ASR is the fraction of legs with positive answer_epoch among those with
  known answer_epoch (zero means unanswered). ACD averages available billsec
  on answered legs. These are leg metrics, not carrier billing totals.
- Peak CPS counts distinct (core, call UUID) groups by their first observed
  start second among matching completed legs. It does not measure live CPS.
  PDD uses progressmsec, not answer time. Heatmap uses browser local end time.
- MOS is FreeSWITCH's inbound estimate. Values outside (0,5] are excluded.
  The graph flags values below 3.5. Loss is the mean of per-leg inbound
  jitter loss ratios expressed as percentages, not a packet-weighted total.
  Jitter is the reported maximum variance, not milliseconds. RTT uses only
  the optional operator-provided channel variable surreal_rtt_ms. Missing
  samples are not converted to zero. Codec is the local read codec.
- Topology shows current core heartbeat, active channel and bridge counts
  and observed sip_gateway_name paths from the latest 500 completed legs.
  It does not probe gateway availability, capacity or SIP registrations.
  A restarted core has a new UUID. Hostname comparisons combine restarts.

## Optional disk spool

Install SQLite development headers, configure CMake with
`-DWITH_EVENT_SPOOL=ON`, and set spool-path in surrealdb.conf.xml to a new
absolute file in a private directory owned by the FreeSWITCH user (0700).
Use one file per node and destination. The module checks file ownership,
rejects group/world permissions and binds the file to URL, namespace and
database. Requires real FFI and connect-on-load. Disabled by default.

The event sender commits queued events, CDRs and bridge messages before
delivery. SQLite stores unencrypted payloads. Use an encrypted volume.
The database limit is 65,536 pages (256 MiB at 4 KiB); leave room for the
journal. Monitor free space, logs and `SELECT count(*) FROM pending` in
SQLite. A full disk or queue can lose events. The initial bounded queue is
in RAM and is not crash-durable. Delivery retries use stable record IDs,
not a distributed exactly-once protocol. Permanently invalid records require
operator intervention. A delayed retry may arrive out of order. Manual API
calls and command acknowledgements are not buffered. When the database is
offline at startup only the sender reconnects; reload the module after
recovery to enable interactive commands and subscriptions.

## Reconciliation and retention

Run `python3 scripts/reconcile.py` periodically on the switch host with a
trusted local fs_cli profile. Requires mod_commands, a working event socket,
the default fs_events table and bridge_uuid. It reads show channels as json,
checks row counts, UUIDs, peers and the core before publishing a snapshot
and current channel states. Use a single non-overlapping job. Capture is
not atomic: the switch scoreboard can lag. Large snapshots (>4,000 JSON
characters), failed peer lookups and restarts should be investigated.
No partial channel lists are intentionally sent. The console never uses ESL.

Run scripts/retention.py with SURREALDB_URL (HTTP(S)), SURREALDB_NS,
SURREALDB_DB, SURREAL_USER and SURREAL_PASS supplied by a secret manager.
Use a dedicated database with default table names. Back up first.

```sh
python3 scripts/retention.py --events-days 14 --cdr-days 90
```

This reports eligible rows. Only add --apply after review. Each run removes
at most 500 rows per source table. Omit --cdr-days to preserve CDRs and
bridge history. Retain closed watermarks longer than the maximum offline
interval. The graph and history events handle dependent edges and projections;
orphan endpoints, call groups, stale active cores and backups require separate
policies. This is not a complete personal data erasure process.

## Validation

- `python3 -B tests/test_freeswitch.py /absolute/path/to/mod_surrealdb.so`
  requires a spool-enabled build, FreeSWITCH tools and Docker. Set FS_MOD_DIR
  for nonstandard module locations. Starts an isolated local switch with
  loopback, not Sofia. Covers offline restart, replay, malformed JSON,
  snapshot, unload/reload and publication. Tested with FreeSWITCH 1.10.13-dev.
- Run `python3 -B tests/benchmark_realtime.py --calls 100` against a
  **disposable** simulator database with SURREALDB_URL, SURREAL_USER and
  SURREAL_PASS. The script installs schema and writes synthetic data.
  One local SurrealDB 4.1.6 in-memory Docker run: 3,100 writes in 17.17 s.
  This measures batched HTTP projection work, not the native queue, SIP
  capacity or production throughput.
- [Browser tests](../console/README.md) cover reports and CSV. Validate
  actual RTP values against your media path and load-test storage and
  reconnection with representative SIP traffic before production use.
