# SurrealSwitch Console

See [reports and deployment](../docs/operations.md) for Voice Quality,
Traffic Analytics, Network Topology and the current release candidate.

Read-only React application. All database traffic goes from the browser to
SurrealDB over WebSocket. FreeSWITCH does not run the web server or JavaScript.

## Docker deployment

Run from the repository root with Docker Compose. Both modes build the same
image locally from the npm lockfile. Nginx serves the application and proxies
WebSocket requests at /rpc. No Node installation or CI service is required.

### Standalone

For a new database, create a private .env file once (do not overwrite existing
credentials). For example, in a shell without an existing .env:

```sh
(umask 077; set -C; printf 'SURREAL_PASS=%s\nVIEWER_PASSWORD=%s\n' \
  "$(openssl rand -hex 32)" "$(openssl rand -hex 24)" > .env)
docker compose up -d --build
```

Open http://127.0.0.1:8080 and use viewer with VIEWER_PASSWORD from .env.
Do not use the admin password in the browser. The database starts empty;
no simulated calls are inserted. The module can connect from the host at
127.0.0.1:8000, namespace test, database test. Provision a separate writer
for FreeSWITCH. Set CONSOLE_PORT and SURREAL_PORT to change the host ports.

The init job reapplies the repository schema and sets the viewer password
on each run. Changing SURREAL_PASS does not rotate an existing admin account.
Keep .env private and back up the data before upgrading. `docker compose down`
preserves the RocksDB volume; do not use -v unless deleting the database.
Repeat the build command after updating sources.

### External

For an existing installation with the schema and viewer already provisioned:

```sh
DB_HOST=db.example.org DB_PORT=443 DB_SCHEME=https \
  docker compose -f compose.external.yml up -d --build
```

Only the console starts. No schema writes, root password or local database
are required. Use a host name reachable from the container, without a path.
The defaults are host.docker.internal, 8000 and http. A database bound only
to the host's loopback interface is not reachable over the Docker gateway.
For HTTPS the certificate must be trusted by the image and match DB_HOST.
Enter the existing namespace, database and viewer at login. Stop with
`docker compose -f compose.external.yml down`.

The web port binds to localhost. For remote use put a TLS reverse proxy
in front of it with WebSocket upgrades enabled for /rpc. The login URL
automatically uses wss on HTTPS. Restrict access to trusted clients: /rpc
forwards database RPC, and authorization depends on SurrealDB permissions.

## Local lab

Use Node 24, npm and Docker Compose. From the repository root:

```sh
export SIM_PASSWORD="$(openssl rand -hex 24)"
export SIM_VIEWER_PASSWORD="$(openssl rand -hex 16)"
export SIM_ROUNDS=30
(cd console && npm ci && npm run build)
docker compose -f compose.realtime.yml --profile web up -d
```

Open http://127.0.0.1:8080, keep the default database settings and sign in as
`lab` with the generated SIM_VIEWER_PASSWORD. Never use SIM_PASSWORD in the browser.
The preview uses a disposable, in-memory database with synthetic phone numbers.
To run more calls, use the commands in [the lab guide](../docs/realtime.md).
The simulator provisions the lab viewer only when the alphanumeric password
is supplied. Shut down from the same shell:

```sh
docker compose -f compose.realtime.yml --profile web down
```

For development, use `npm run dev` in console/ instead of the web profile.
VITE_LAB_PASSWORD is an optional **development-only** shortcut for a local
disposable viewer. It is visible to anyone accessing the dev server. Do not
put real credentials in Vite variables. The static build prompts for login.

With Chrome installed and simulator traffic active, run the browser smoke test
in console/ from the same shell: `CONSOLE_URL=http://127.0.0.1:8080 npm test`.
It verifies sign-in, filters, history, bridge notifications, canvas pixels
and layout on desktop and mobile.

## Existing installations

Install schema/realtime.surql, examples/cdr_graph.surql, examples/call_graph.surql
and schema/history.surql in that order. Configure the [event filter](../docs/realtime.md)
and [CDR graph](../docs/cdr-graph.md) and provision a dedicated viewer.
Use separate databases per tenant. Every viewer can see all projected phone
numbers in that database. Use HTTPS and wss:// outside the local lab.

- Overview samples active calls and channels once per second while connected.
  Changing node or reconnecting resets samples. Nodes without a heartbeat
  within 90 seconds are excluded from live counts.
- Live calls groups counters by core and call UUID; each table row is a channel.
- Graph Explorer queries the database on demand, independently of the live
  history window. Communication groups completed legs by caller and dialed
  number. Select a node for incoming/outgoing counts or a pair for its latest
  50 calls. Select a call to open Conversation, or open it directly from
  History. Export the graph as PNG from the graph toolbar.
- History keeps the latest 500 completed legs and 1,000 bridge observations
  across all nodes. Filtering applies within this window. The detail graph
  uses origin links and bridge starts; the list includes bridge ends. A
  transfer flag indicates recorded history, not a confirmed transfer.
  Only new or updated CDRs are projected. Old modules without core_uuid
  cannot attribute history to a specific server.

## Incident Center and Relationship Intelligence

Both views compare the selected period with the preceding interval of equal
length, by leg end time. Above 20,000 legs across both periods, narrow the
window. Select evidence to open Call Investigation.

Incident Center refreshes once per minute while open. Per core it flags
at least three failed or unanswered legs at twice the previous count or
more, a 20 percentage point ASR drop (at least five known answers per
period), and mean MOS below 3.5 or down by 0.5 (three valid measurements).
No answer and no user response are separate from failures. Normal clearing,
originator cancellation and losing a race are excluded from failures.
Missing or stale heartbeats (90 seconds) indicate missing telemetry, not
proof that a switch is down. These are review signals, not persistent alerts.

Relationship Intelligence uses undirected number pairs across selected nodes.
Degree counts distinct peers; groups connect pairs with at least two distinct
conversations. Comparison ranks absolute changes in conversation count.
Transfer paths infer destination order from distinct leg start times only
when a transfer was recorded. A repeated non-adjacent destination is a
possible loop, not proof: parallel dialing and partial windows can mislead.

## Optional SIP Ladder

Capture is off by default. No extra FreeSWITCH module or CDR callback is
needed. Enabling capture makes Sofia copy SIP messages to a UDP socket;
this is not free. Enable only on the profile being investigated. HEP packets
can contain unredacted credentials and SDP before the collector filters them.
Keep UDP 9060 on a trusted local machine, never expose it publicly.

Apply the current schema/history.surql before capturing. Use a dedicated
existing HTTP RPC writer authorized to insert and delete fs_sip records.
Set SIP_DB_USER and SIP_DB_PASS in the private .env. Defaults are
SIP_DB_URL=http://db:8000, SIP_NS=test, SIP_DB=test, SIP_RETENTION_HOURS=24
(1–720). For an external database use its reachable HTTPS base URL and
replace compose.yml below with compose.external.yml.

```sh
docker compose -f compose.yml -f compose.sip.yml up -d --build
```

In sofia.conf.xml global_settings add:

```xml
<param name="capture-server" value="udp:127.0.0.1:9060;hep=3"/>
```

Under settings in the chosen Sofia profile add:

```xml
<param name="sip-capture" value="true"/>
```

Apply profile changes during maintenance. Disable sip-capture before stopping
the collector. The Compose service is limited to 0.5 CPU and 128 MiB.
UDP delivery is best effort. Batches of at most 100 are discarded on write
failure, independently of CDR spooling. Expiration runs each minute only
while the collector is running. Monitor logs for write and retention errors.

Open Graph Explorer → Conversation → SIP Ladder. The first 500 matching
messages are queried on demand using a hash of the SIP Call-ID. Reused
Call-IDs can mix dialogs. Only newly projected legs with a Call-ID have a
key. Viewers can read endpoint addresses, times, method/status, CSeq and
selected audio SDP lines, not original packets or authorization headers.
Missing messages are not evidence that a packet was never sent.

Run `bash tests/test-runtime-matrix.sh packaging/matrix.example hep` to test
capture with SIPp in isolated containers. Compare with the stress mode.

## Call Investigation

From History, select a completed leg and open Graph Explorer. Conversation
shows each leg on a shared time axis. Select a row to inspect release evidence,
cause, quality and timestamps. Export report downloads JSON with phone numbers,
UUIDs and event times (Unix seconds; bridge at_us is microseconds). Treat it
as sensitive call data.

The diagram distinguishes time before answer from connected time, not actual
ringing or speech. Progress can include early media. Transfer markers require
a timestamped blind or attended transfer. SIP disposition identifies the
signaling peer or FreeSWITCH on this leg, not necessarily the person who
ended the conversation. The timeline is not a SIP packet trace. MOS below
3.5 and non-normal clearing causes are review flags, not root-cause findings.

For external installations reapply schema/history.surql and upgrade the
module for SIP disposition, termination status and progress time. Existing
history is not backfilled. Missing evidence remains unknown.

## Graph Explorer semantics

The graph is a snapshot. Run again to refresh. Presets use a rolling interval;
custom dates use browser local time and include the final minute. Filters apply
to individual legs by end time, direction, duration in seconds, number substring
and exact hangup cause. Missing endpoints are excluded. Each directed pair
counts distinct (core, call UUID) groups. Leg time sums durations, including
overlaps and ringing, not answered talk time. The same conversation may
contribute to several pairs. The graph shows the top 100 pairs by volume;
node totals cover only the displayed pairs. All nodes combines matching phone
numbers across switches. Select one switch if extensions overlap.

Conversation retrieves all recorded legs of the selected group, including
those outside the initial filters. Dashed edges show origination and green
edges show recorded bridge starts. The timeline includes observed starts and
ends; missing events are not reconstructed. A manual lookup requires the
group UUID, not a SIP Call-ID. Historical coverage starts when the history
projection was installed.

### Number Intelligence

Select a number in Communication or open Number Intelligence and enter an
exact number. The profile uses the node filter and its own 24-hour, 7-day
or 30-day window, not the top 100 graph pairs. Incoming means the number
was dialed; outgoing means it appeared as caller ID. The same conversation
can appear in both totals but counts once overall per core and call UUID.
Average duration is per matching leg with a recorded duration, not talk time.
Contact counts exclude the number itself. Select one of the top 20 contacts
to explore it, or one of the 50 most recent conversations to open its replay.
The Communication graph shortcut uses the graph's partial number search.

### Conversation Replay

Open a completed conversation and use Play, pause, event stepping, the
position slider or 1x–10x speed. Full graph restores the aggregate view.
Legs appear at recorded start and fade at end. A bridge disappears on
unbridge or leg termination. Leg times have second resolution and may
coincide. A missing start prevents a leg from appearing during playback.
Only distinct timestamps enable replay. Transfer flags are annotations,
not timed events. No audio, answer events or missing intervals are inferred.

Run `node --test timeline.test.mjs` with Node 24 for standalone replay tests.

Subscribers are established before reading the snapshot. On disconnection the
console marks the last view as stale and retries. This cannot recover events
lost before ingestion. The console sends no FreeSWITCH commands.
