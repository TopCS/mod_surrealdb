# Real-time lab

Run from the repository root with Docker Compose. This starts an isolated
SurrealDB 4.1.6 in memory on localhost:18000 and a Python simulator. No
FreeSWITCH, ESL, application server or web UI is required.

```sh
export SIM_PASSWORD="$(openssl rand -hex 24)"
docker compose -f compose.realtime.yml up -d
docker compose -f compose.realtime.yml logs -f simulator
```

Keep the password in the same shell for subsequent commands. The simulator
initializes namespace `simulation`, database `traffic`, and runs one round:
two nodes, each with a normal call, a blind transfer and an unanswered attempt
in parallel. Channels close at the end; CDRs and graph history remain. For a
longer run, start another batch while the database is running:

```sh
docker compose -f compose.realtime.yml run --rm simulator --nodes 3 --rounds 5 --interval 1
```

Use a second terminal or a WebSocket client to monitor during traffic.
Each simulator process uses fresh core UUIDs. Set SIM_PORT before startup to
change the host port. Use --rounds 0 only for supervised runs: raw events,
completed channels, bridges and history accumulate. No retention job is installed.

Run the integration tests, then destroy the lab (including all data):

```sh
docker compose -f compose.realtime.yml run --rm --entrypoint python simulator cmd/simulator/test_realtime.py -v
docker compose -f compose.realtime.yml down
```

Tests add synthetic data. Use a disposable instance only. The simulator uses
the lab administrator for bootstrap and fixture generation. Never point it
at a production database or ship its credentials to the browser.

## Reading state

Create a dedicated viewer as administrator using bound parameters in a trusted
client. Use record sign-in with access method `console`, variables `login` and
`pass`. No public signup. All viewers can see all nodes and phone numbers in
this database. Use separate databases for separate trust boundaries. This
schema is for a new database; IF NOT EXISTS does not replace existing grants.

```surql
CREATE fs_viewer SET login = $login, hash = crypto::argon2::generate($pass);
```

Subscribe over WebSocket first, buffer notifications while fetching the
snapshot, then merge by record ID and newest clock. Repeat after reconnect.
Subscribe without an active filter so closures are delivered as updates.
Remove inactive rows from the UI; handle DELETE notifications as well.

```surql
LIVE SELECT * FROM fs_node;
LIVE SELECT * FROM fs_channel;
LIVE SELECT * FROM fs_live_bridge;

SELECT * FROM fs_node;
SELECT * FROM fs_channel WHERE active;
SELECT * FROM fs_live_bridge WHERE active;
SELECT node, call_uuid, count() AS legs FROM fs_channel WHERE active GROUP BY node, call_uuid;
```

Group active channels by (node, call_uuid) in the client. This is a grouping
hint, not a billing count. Bridge edges use sorted UUID pairs, not caller
direction. A bridge may precede either channel. Only the three projections
are exposed by realtime.surql to viewers, not raw events, CDRs or credentials.
The simulator also installs [history.surql](../schema/history.surql) for
the [browser console](../console/README.md), adding two sanitized history
projections. Set SIM_VIEWER_PASSWORD before starting to provision a lab viewer.

## FreeSWITCH input and limits

Install [realtime.surql](../schema/realtime.surql) in a dedicated test database.
The existing generic sink supplies the input. Merge these settings with
the connection settings and use a trusted ingestion identity:

```xml
<param name="enable-events" value="true"/>
<param name="event-table" value="fs_events"/>
<param name="event-filter" value="HEARTBEAT,CHANNEL_CREATE,CHANNEL_PROGRESS,CHANNEL_PROGRESS_MEDIA,CHANNEL_ANSWER,CHANNEL_HOLD,CHANNEL_UNHOLD,CHANNEL_BRIDGE,CHANNEL_UNBRIDGE,CHANNEL_HANGUP_COMPLETE,CHANNEL_DESTROY"/>
```

For completed calls, configure the [optional historical graph](cdr-graph.md)
separately. Raw headers can contain sensitive SIP information. Restrict writes,
limit retention and test throughput before deployment: database events run
in the ingestion transaction and the module's bounded queue can drop events.

- Core-UUID identifies one process lifetime. Hostname is a label, not a key.
  Compare heartbeat_at with the expected heartbeat interval and mark stale
  cores unknown rather than counting their channels as live. Synchronize clocks.
- Event-Date-Timestamp (microseconds) and Event-Sequence order each resource.
  Closed rows prevent late events from reopening channels. Retain them beyond
  the maximum replay window. Missing intermediate events can leave incomplete metadata.
- Browser resubscription restores database state, not events lost before ingestion.
  The simulator emits a synthetic FS_SNAPSHOT at the end of each round.
  This is **not** a native FreeSWITCH event. A trusted source can publish a
  complete list of active channel UUIDs in channels and sorted UUID pairs in
  bridges, with Core-UUID and the capture clock. The snapshot closes absent
  older rows and fences late events. It does not create missing channels;
  replay current state with newer events to restore those. Never send partial lists.
   The [optional local reconciler](operations.md) produces snapshots outside the module.
