# FreeSWITCH CDR graph

The optional [SurrealQL event](../examples/cdr_graph.surql) projects each new
CDR into a graph without changing FreeSWITCH or replacing the original record:

    fs_endpoint -> fs_originated -> fs_cdr -> fs_dialed -> fs_endpoint

One CDR is one channel leg (FreeSWITCH Unique-ID), not necessarily a whole
conversation. The destination is what was dialed, not proof of an answer.
Repeated attempts stay separate. Duration, billsec and hangup_cause remain
on the leg. Neither a caller ID nor a dialed extension identifies a person.

## Enable

1. Select an existing namespace and database on SurrealDB 4.1.6. Test in a
   disposable database first. Use the default `fs_cdr` table or adapt all
   references in the script to your configured table.
2. Run `examples/cdr_graph.surql` with schema privileges. Existing definitions
   are not overwritten. Check permissions with the actual ingestion account:
   the synchronous event runs in the CDR transaction, so an error can reject
   the CDR. The module does not retry failed queue entries.
3. Run `tests/cdr_graph.surql` only in an empty test database. It deletes its fixtures.
   Enable `enable-cdr` in FreeSWITCH and check a completed leg.

Only new records and changes to context or either number trigger projection.
Historical records are not backfilled. Removing the event with
`REMOVE EVENT fs_project_cdr ON TABLE fs_cdr;` stops projection but preserves data.

Endpoints use [context, trimmed number]. Missing context uses an empty string.
Do not share a database across tenants with overlapping contexts unless you
add a trusted tenant key. No country code or prefix is inferred. Missing and
common anonymous values are skipped independently. Deleting a CDR removes its
edges, not the endpoints. Include endpoint numbers and IDs in access and
retention policies.

## Queries

Recent legs from extension 100 in context office:

```surql
SELECT id, start_epoch, billsec, hangup_cause,
       ->fs_dialed->fs_endpoint.number AS dialed
FROM fs_cdr
WHERE fs_endpoint:['office', '100'] IN <-fs_originated<-fs_endpoint
ORDER BY start_epoch DESC LIMIT 20;
```

Who dialed extension 200?

```surql
SELECT <-fs_dialed<-fs_cdr<-fs_originated<-fs_endpoint.number AS callers
FROM fs_endpoint:['office', '200'];
```

## Conversations, bridges and transfers

Install [call_graph.surql](../examples/call_graph.surql) after the endpoint
script in the same database. Both scripts assume the default CDR table.
Run [the test](../tests/call_graph.surql) in an empty disposable database.
Rebuild and deploy the module, set both `enable-cdr` and `enable-call-graph`
to `true` and reload the module. The generic `enable-events` sink is independent.
The ingestion account must also be able to create `fs_bridge_event` records.

    fs_call -> fs_has_leg -> fs_cdr
    fs_cdr -> fs_spawned -> fs_cdr
    fs_cdr -> fs_bridge -> fs_cdr
    fs_cdr -> fs_has_transfer -> fs_transfer

The projection processes new, append-only records, not historical rows or
edits to correlation fields. It groups legs by Channel-Call-UUID. If absent
or reset to the leg's own ID, it prefers originating_leg_uuid, then the leg ID.
This is a grouping hint, not a global conversation identifier. A transfer can
span groups. Follow fs_spawned for origination and fs_bridge for observed
connections. Neither relation alone proves answered audio.

Bridge starts and ends are separate observations with FreeSWITCH timestamps
in microseconds, not inferred intervals. They can arrive before either leg.
The shared queue can drop observations under load. Missing CDRs leave unresolved
references; deleting a leg can remove associated edges. Retain the source
fs_bridge_event rows as long as needed and expire them separately. Deleting
one removes its edge. Empty fs_call groups also need separate retention.

The CDR stores transfer_history (falling back to transfer_source). Recognized
bl_xfer and att_xfer entries retain the epoch string, channel UUID and raw
destination or SIP details. Unknown formats remain in the CDR. These entries
describe transfer requests, not guaranteed success or a verified target leg.
Restrict access to SIP details. Deleting the CDR removes its transfer records.

Replace the example UUID with the group key:

```surql
LET $call = type::record("fs_call", "12345678-1234-1234-1234-123456789012");
LET $legs = SELECT VALUE out FROM fs_has_leg WHERE in = $call;
SELECT id, direction, caller_id_number, destination_number, billsec,
       ->fs_spawned->fs_cdr AS children, ->fs_has_transfer->fs_transfer.* AS transfers
FROM $legs;
SELECT in, out, phase, at_us FROM fs_bridge
WHERE in IN $legs OR out IN $legs ORDER BY at_us;
```
