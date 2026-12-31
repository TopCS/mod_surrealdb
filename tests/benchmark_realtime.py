"""Exercise the database projection with synthetic, batched messages in the disposable lab."""
import argparse
from pathlib import Path
import sys
import time
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "cmd/simulator"))
from simulate import Database, Switch, scenario, write


def benchmark(n):
    db = Database()
    db.setup()
    nodes = [Switch(f"bench-{i}") for i in range(3)]
    before = time.monotonic()
    messages = 0
    for i in range(n):
        node = nodes[i % len(nodes)]
        events = [write("fs_events", node.event("HEARTBEAT"))]
        events.extend(scenario(node, transfer=True, number=100+i%30))
        batch = "".join(events)
        messages += batch.count("CREATE ")
        db.sql(batch)
    elapsed = time.monotonic()-before
    for node in nodes:
        key = f"fs_node:`{node.core}`"
        assert not db.sql(f"SELECT * FROM fs_channel WHERE node={key} AND active")
        assert not db.sql(f"SELECT * FROM fs_live_bridge WHERE node={key} AND active")
    print(f"{n} conversations, {messages} records in {elapsed:.2f}s: {messages/elapsed:.1f} records/s")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--calls",type=int,default=100)
    benchmark(parser.parse_args().calls)
