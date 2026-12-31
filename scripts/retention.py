"""Bounded cleanup for a dedicated SurrealSwitch database. Dry run by default."""
import argparse
import base64
import json
import os
import time
import urllib.request


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--events-days", type=int, required=True)
    parser.add_argument("--cdr-days", type=int)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if args.events_days < 1 or (args.cdr_days is not None and args.cdr_days < 1):
        parser.error("Use positive retention periods")
    now = int(time.time())
    cutoff = (now - args.events_days * 86400) * 1000000
    rules = {
        "fs_events": f"`Event-Date-Timestamp` != NONE AND <int>`Event-Date-Timestamp` < {cutoff}",
        "fs_live_bridge": f"active = false AND clock[0] < {cutoff}",
        "fs_channel": f"active = false AND clock[0] < {cutoff}",
    }
    if args.cdr_days:
        end = now - args.cdr_days * 86400
        rules.update(fs_bridge_event=f"at_us > 0 AND at_us < {end*1000000}",
                     fs_cdr=f"end_epoch > 0 AND end_epoch < {end}")
    auth = os.environ["SURREAL_USER"]+":"+os.environ["SURREAL_PASS"]
    headers = {"Accept":"application/json","Authorization":"Basic "+base64.b64encode(auth.encode()).decode(),
               "Surreal-NS":os.environ["SURREALDB_NS"],"Surreal-DB":os.environ["SURREALDB_DB"]}
    for table,where in rules.items():
        sql = f"SELECT count() AS eligible FROM {table} WHERE {where} GROUP ALL"
        if args.apply:
            sql = f"DELETE (SELECT VALUE id FROM {table} WHERE {where} LIMIT 500) RETURN BEFORE"
        req = urllib.request.Request(os.environ["SURREALDB_URL"].rstrip("/")+"/sql",sql.encode(),headers)
        with urllib.request.urlopen(req,timeout=60) as response:
            result = json.load(response)[0]
        if result["status"] != "OK":
            raise RuntimeError(result["result"])
        print(table, "deleted" if args.apply else "eligible",
              len(result["result"]) if args.apply else (result["result"] or [{"eligible":0}])[0]["eligible"])


if __name__ == "__main__":
    main()
