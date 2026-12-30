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
