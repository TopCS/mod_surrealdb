"""Integration tests against a disposable SurrealDB instance."""
import json
import secrets
import unittest

from simulate import Database, Switch, scenario, write


class Realtime(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = Database()
        cls.db.setup()

    def setUp(self):
        self.node = Switch("alpha")

    def send(self, *events):
        self.db.sql("".join(write("fs_events", event) for event in events))

    def rows(self, table):
        return self.db.sql(f"SELECT * FROM {table} WHERE node = fs_node:`{self.node.core}` AND active")

    def test_order_and_snapshot(self):
        event = self.node.event
        create = event("CHANNEL_CREATE", "a")
        answer = event("CHANNEL_ANSWER", "a")
        self.send(answer, create, answer)
        self.assertEqual(self.rows("fs_channel")[0]["state"], "ANSWERED")
        pair = {"Bridge-A-Unique-ID": "b", "Bridge-B-Unique-ID": "a"}
        bridge = event("CHANNEL_BRIDGE", **pair)
        self.send(bridge, bridge)
        self.assertEqual(len(self.rows("fs_live_bridge")), 1)
        self.send(event("CHANNEL_UNBRIDGE", **dict(zip(pair, ["a", "b"]))), bridge)
        self.assertFalse(self.rows("fs_live_bridge"))
        late = event("CHANNEL_CREATE", "late")
        self.send(event("CHANNEL_BRIDGE", **pair), event("FS_SNAPSHOT", channels=[], bridges=[]),
                  late, answer)
        self.assertFalse(self.rows("fs_channel"))
        self.assertFalse(self.rows("fs_live_bridge"))

    def test_isolation(self):
        other = Switch("beta")
        self.send(self.node.event("CHANNEL_CREATE", "same"), other.event("CHANNEL_CREATE", "same"),
                  other.event("CHANNEL_DESTROY", "same"))
        self.assertEqual(len(self.rows("fs_channel")), 1)

    def test_call_graph(self):
        for step in scenario(self.node, transfer=True):
            self.db.sql(step)
        self.assertFalse(self.rows("fs_channel"))
        self.assertFalse(self.rows("fs_live_bridge"))
        legs = self.db.sql(f"SELECT * FROM fs_channel WHERE node = fs_node:`{self.node.core}`")
        self.assertEqual(len(legs), 3)
        self.assertEqual(len({leg["call_uuid"] for leg in legs}), 1)
        group = legs[0]["call_uuid"]
        transfers = self.db.sql(f"SELECT * FROM fs_transfer WHERE channel_uuid = '{group}'")
        self.assertEqual(len(transfers), 1)
        history = self.db.sql(f"SELECT * FROM fs_history WHERE call_uuid = '{group}'")
        self.assertEqual(len(history), 3)
        self.assertEqual(sum(row["transferred"] for row in history), 1)
        self.assertTrue(all(row["core"] == self.node.core for row in history))
        observations = self.db.sql(f"SELECT * FROM fs_history_bridge WHERE '{group}' IN pair")
        self.assertEqual(len(observations), 4)

    def test_viewer(self):
        login, password = secrets.token_hex(8), secrets.token_hex(20)
        self.db.sql(f"CREATE fs_viewer SET login = '{login}', hash = crypto::argon2::generate('{password}')")
        payload = dict(ns="simulation", db="traffic", ac="console", login=login, **{"pass": password})
        auth = self.db.request("/signin", json.dumps(payload),
                               {"Accept": "application/json", "Content-Type": "application/json"})
        headers = dict(self.db.headers, Authorization="Bearer " + auth["token"])
        self.send(self.node.event("CHANNEL_CREATE", "visible"))
        query = f"SELECT * FROM fs_channel WHERE node = fs_node:`{self.node.core}`"
        self.assertEqual(len(self.db.sql(query, headers)), 1)
        self.assertFalse(self.db.sql("SELECT * FROM fs_events", headers))
        self.assertFalse(self.db.sql("SELECT * FROM fs_viewer", headers))
        self.db.sql(f"UPDATE fs_channel SET active = false WHERE node = fs_node:`{self.node.core}`", headers)
        self.assertEqual(len(self.rows("fs_channel")), 1)


if __name__ == "__main__":
    unittest.main()
