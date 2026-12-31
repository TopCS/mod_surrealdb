# SurrealSwitch Console

Read-only React application. All database traffic goes from the browser to
SurrealDB over WebSocket. FreeSWITCH does not run the web server or JavaScript.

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

Subscribers are established before reading the snapshot. On disconnection the
console marks the last view as stale and retries. This cannot recover events
lost before ingestion. The console sends no FreeSWITCH commands.
