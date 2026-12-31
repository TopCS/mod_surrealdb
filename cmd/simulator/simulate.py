"""Disposable FreeSWITCH traffic generator for the realtime schema."""
import argparse
import base64
import json
import os
import re
from pathlib import Path
import time
import urllib.error
import urllib.request
from uuid import uuid4


class Database:
    def __init__(self, namespace="simulation", database="traffic"):
        if not all(re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", name) for name in (namespace, database)):
            raise ValueError("Invalid database identifier")
        self.namespace = namespace
        self.database = database
        self.url = os.environ["SURREALDB_URL"].rstrip("/")
        credentials = os.environ["SURREAL_USER"] + ":" + os.environ["SURREAL_PASS"]
        self.headers = {
            "Accept": "application/json",
            "Authorization": "Basic " + base64.b64encode(credentials.encode()).decode(),
            "Surreal-NS": namespace,
            "Surreal-DB": database,
        }

    def request(self, path, body, headers=None):
        req = urllib.request.Request(self.url + path, body.encode(), headers or self.headers)
        try:
            with urllib.request.urlopen(req, timeout=10) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            raise RuntimeError(error.read().decode()) from error

    def sql(self, query, headers=None):
        result = self.request("/sql", query, headers)
        for statement in result:
            if statement["status"] != "OK":
                raise RuntimeError(statement["result"])
        return result[-1]["result"]

    def setup(self):
        for attempt in range(30):
            try:
                self.sql(f"DEFINE NAMESPACE IF NOT EXISTS {self.namespace}; "
                         f"DEFINE DATABASE IF NOT EXISTS {self.database};")
                break
            except urllib.error.URLError:
                if attempt == 29:
                    raise
                time.sleep(1)
        root = Path(__file__).resolve().parents[2]
        for script in ("schema/realtime.surql", "examples/cdr_graph.surql", "examples/call_graph.surql",
                       "schema/history.surql"):
            self.sql((root / script).read_text())
        password = os.environ.get("SIM_VIEWER_PASSWORD")
        if password:
            if not password.isalnum():
                raise ValueError("Use an alphanumeric lab viewer password")
            self.sql("UPSERT fs_viewer:lab SET login = 'lab', hash = crypto::argon2::generate('"
                     + password + "')")


class Switch:
    def __init__(self, name):
        self.name = name
        self.core = str(uuid4())
        self.seq = 0

    def event(self, kind, leg=None, **fields):
        self.seq += 1
        data = {"Core-UUID": self.core, "FreeSWITCH-Hostname": self.name,
                "Event-Name": kind, "Event-Date-Timestamp": str(time.time_ns() // 1000),
                "Event-Sequence": str(self.seq), **fields}
        if leg:
            data["Unique-ID"] = leg
        return data


def write(table, data):
    # Only locally generated fixtures, never external event input.
    return "CREATE " + table + " CONTENT " + json.dumps(data) + " RETURN NONE;"


def scenario(node, transfer=False, failed=False, number=100):
    a, b, c = (str(uuid4()) for _ in range(3))
    legs = [a] if failed else [a, b, c] if transfer else [a, b]
    caller = str(number)
    numbers = {a: str(number + 100), b: str(number + 101), c: str(number + 202)}
    started = {}
    answered = {}

    def channel(kind, leg, **fields):
        data = node.event("CHANNEL_" + kind, leg, **fields)
        if kind == "ANSWER":
            answered[leg] = int(time.time())
        if kind == "CREATE":
            started[leg] = int(time.time())
            data.update({"Channel-Call-UUID": a, "Caller-Caller-ID-Number": caller,
                         "Caller-Destination-Number": numbers[leg],
                         "Call-Direction": "inbound" if leg == a else "outbound"})
            if leg != a:
                data["variable_originating_leg_uuid"] = a
        return write("fs_events", data)

    def bridge(peer, phase):
        kind = "CHANNEL_BRIDGE" if phase == "start" else "CHANNEL_UNBRIDGE"
        data = node.event(kind, a, **{"Bridge-A-Unique-ID": a, "Bridge-B-Unique-ID": peer})
        return write("fs_events", data) + write("fs_bridge_event", {
            "leg_a": a, "leg_b": peer, "phase": phase, "at_us": int(data["Event-Date-Timestamp"])})

    yield channel("CREATE", a)
    yield channel("PROGRESS", a)
    if not failed:
        yield channel("ANSWER", a)
        for peer in legs[1:]:
            yield channel("CREATE", peer)
            yield channel("PROGRESS_MEDIA", peer)
            yield channel("ANSWER", peer) + bridge(peer, "start")
            yield channel("HOLD", a)
            yield channel("UNHOLD", a)
            yield bridge(peer, "end")
            if transfer and peer == b:
                transferred = int(time.time())

    cause = "NO_ANSWER" if failed else "NORMAL_CLEARING"
    for leg in reversed(legs):
        end = int(time.time())
        cdr = dict(id=leg, core_uuid=node.core, call_uuid=a, caller_id_number=caller, destination_number=numbers[leg],
                   context=node.name, direction="inbound" if leg == a else "outbound",
                   start_epoch=started[leg], end_epoch=end, duration=end-started[leg], hangup_cause=cause)
        sample = number + legs.index(leg)
        cdr.update(gateway=f"carrier-{sample % 3 + 1}", pdd_ms=180 + sample % 7 * 90,
                   answer_epoch=answered.get(leg, 0), billsec=end-answered.get(leg, end))
        if leg in answered:
            cdr.update(codec=["PCMA", "PCMU", "OPUS"][sample % 3],
                       mos=round(4.5 - sample % 9 * .19, 2), loss_rate=sample % 6 / 200,
                       jitter_max_variance=sample % 12 * 1.5, rtt_ms=22 + sample % 10 * 8)
        if leg != a:
            cdr["originating_leg_uuid"] = a
        elif transfer and not failed:
            cdr["transfer_history"] = f"{transferred}:{a}:bl_xfer:{numbers[c]}/{node.name}/XML"
        yield channel("HANGUP_COMPLETE", leg, **{"Hangup-Cause": cause}) + write("fs_cdr", cdr)
        yield channel("DESTROY", leg)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rounds", type=int, default=1, help="0 runs continuously")
    parser.add_argument("--nodes", type=int, default=2)
    parser.add_argument("--interval", type=float, default=1)
    args = parser.parse_args()
    if args.rounds < 0 or args.nodes < 1 or args.interval < 0:
        parser.error("nodes must be positive; rounds and interval cannot be negative")
    db = Database()
    db.setup()
    nodes = [Switch(f"fs-{i+1}") for i in range(args.nodes)]
    count = 0
    while not args.rounds or count < args.rounds:
        def delayed(delay, call):
            for _ in range(delay):
                yield ""
            yield from call

        calls = [delayed((i + j * 2) % 5, scenario(n, number=100 + i * 10 + j + count % 7, **options))
                 for i, n in enumerate(nodes)
                 for j, options in enumerate(({}, {"transfer": True}, {"failed": True}))]
        while calls:
            batch = [write("fs_events", n.event("HEARTBEAT")) for n in nodes]
            for call in calls.copy():
                step = next(call, None)
                if step is None:
                    calls.remove(call)
                else:
                    batch.append(step)
            db.sql("".join(batch))
            time.sleep(args.interval)
        for node in nodes:
            db.sql(write("fs_events", node.event("FS_SNAPSHOT", channels=[], bridges=[])))
        count += 1
        print(f"Completed round {count}: {len(nodes)*3} conversations", flush=True)


if __name__ == "__main__":
    main()
