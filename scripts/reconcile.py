"""Run periodically on the FreeSWITCH host using a restricted local fs_cli profile."""
import json
import subprocess
import time
from uuid import UUID


def cli(command):
    return subprocess.check_output(["fs_cli", "-x", command], text=True, timeout=15).strip()


def snapshot(run=cli):
    core = str(UUID(run("global_getvar core_uuid").strip()))
    clock = time.time_ns() // 1000
    data = json.loads(run("show channels as json"))
    rows = data.get("rows", [])
    ids = {str(UUID(r["uuid"])) for r in rows}
    if data["row_count"] != len(rows) or len(ids) != len(rows):
        raise ValueError("Incomplete channel listing")
    pairs = set()
    events = []
    for row in rows:
        uuid = str(UUID(row["uuid"]))
        peer = run(f"uuid_getvar {uuid} bridge_uuid").strip()
        if peer not in ("_undef_", ""):
            peer = str(UUID(peer))
            if peer not in ids or peer == uuid:
                raise ValueError("Bridge changed during snapshot")
            pairs.add(tuple(sorted((uuid, peer))))
        kind = {"ACTIVE":"ANSWER", "HELD":"HOLD", "RINGING":"PROGRESS",
                "EARLY":"PROGRESS_MEDIA"}.get(row["callstate"], "CREATE")
        events.append({"Event-Name":"CHANNEL_"+kind, "Unique-ID":uuid,
                       "Channel-Call-UUID":row.get("call_uuid") or uuid,
                       "Call-Direction":row.get("direction"),
                       "Caller-Caller-ID-Number":row.get("cid_num"),
                       "Caller-Destination-Number":row.get("dest")})
    if core != str(UUID(run("global_getvar core_uuid").strip())):
        raise ValueError("Core restarted during snapshot")
    events.extend({"Event-Name":"CHANNEL_BRIDGE","Bridge-A-Unique-ID":a,"Bridge-B-Unique-ID":b}
                  for a,b in sorted(pairs))
    events.insert(0, {"Event-Name":"FS_SNAPSHOT","channels":sorted(ids),"bridges":sorted(pairs)})
    for index,event in enumerate(events):
        event.update({"Core-UUID":core,"Event-Date-Timestamp":str(clock),"Event-Sequence":str(index)})
    return events


def reconcile(run=cli):
    events = snapshot(run)
    for event in events:
        payload = json.dumps(event, separators=(",",":"))
        if len(payload) > 4000:
            raise ValueError("Snapshot exceeds CLI limit")
        reply = run("surrealdb.publish fs_events "+payload)
        if not reply.startswith("+OK"):
            raise RuntimeError("Snapshot publish failed")
    return len(events)


if __name__ == "__main__":
    print("Published", reconcile(), "snapshot records")
