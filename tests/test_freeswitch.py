"""Opt-in integration test: temporary FreeSWITCH, loopback legs and Docker DB."""
from pathlib import Path
import os
import secrets
import socket
import sqlite3
import subprocess as sp
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "cmd/simulator"))
from simulate import Database
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from reconcile import reconcile


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait(probe, seconds=25):
    for _ in range(seconds*4):
        if probe():
            return
        time.sleep(.25)
    raise RuntimeError(f"Timeout: {probe}")


def test(module, root):
    stress = os.getenv("TEST_MODE") in ("stress", "hep")
    sofia = ""
    if stress:
        from sip_load import profile, traffic
        sofia = profile
        if os.getenv("TEST_HEP"):
            sofia = sofia.replace("<profiles>", '<global_settings><param name="capture-server" value="udp:127.0.0.1:9060;hep=3"/></global_settings><profiles>').replace('<param name="sip-ip"', '<param name="sip-capture" value="true"/><param name="sip-ip"')
    esl, dbport = port(), port()
    secret = secrets.token_hex(16)
    os.environ.update(SURREAL_USER="test", SURREAL_PASS=secret, SURREALDB_URL=f"http://127.0.0.1:{dbport}")
    db = Database()
    mods = Path(os.getenv("FS_MOD_DIR", "/usr/local/freeswitch/mod"))
    if stress:
        (root / "mod_sofia.so").symlink_to(mods / "mod_sofia.so")
    for name in ("console", "commands", "event_socket", "loopback", "dptools", "dialplan_xml"):
        (root / f"mod_{name}.so").symlink_to(mods / f"mod_{name}.so")
    (root / "mod_surrealdb.so").symlink_to(module.resolve())
    bundled = module.resolve().with_name("libsurrealdb_ffi.so")
    if bundled.is_file():
        (root / bundled.name).symlink_to(bundled)
    spool = root / "pending.db"
    (root/"freeswitch.xml").write_text(f"""
<document type="freeswitch/xml"><section name="configuration">
{sofia}
<configuration name="switch.conf"><settings><param name="max-sessions" value="100"/></settings></configuration>
<configuration name="modules.conf"><modules>
<load module="mod_console"/><load module="mod_commands"/><load module="mod_dptools"/><load module="mod_dialplan_xml"/>
<load module="mod_loopback"/><load module="mod_event_socket"/><load module="mod_surrealdb"/>
{'<load module="mod_sofia"/>' if stress else ''}
</modules></configuration>
<configuration name="event_socket.conf"><settings>
<param name="listen-ip" value="127.0.0.1"/><param name="listen-port" value="{esl}"/>
<param name="password" value="{secret}"/></settings></configuration>
<configuration name="surrealdb.conf"><settings>
<param name="url" value="127.0.0.1:{dbport}"/><param name="username" value="test"/>
<param name="password" value="{secret}"/><param name="namespace" value="simulation"/>
<param name="database" value="traffic"/><param name="enable-cdr" value="true"/>
<param name="enable-call-graph" value="true"/><param name="spool-path" value="{spool}"/>
<param name="enable-events" value="true"/><param name="event-table" value="fs_events"/>
<param name="event-filter" value="CHANNEL_CREATE,CHANNEL_ANSWER,CHANNEL_HANGUP_COMPLETE"/>
</settings></configuration></section>
<section name="dialplan"><context name="default"><extension name="test"><condition>
<action application="answer"/><action application="sleep" data="{10000 if stress else 1000}"/>
</condition></extension></context></section></document>""")

    def cli(cmd):
        return sp.run(["fs_cli", "-H", "127.0.0.1", "-P", str(esl), "-p", secret, "-x", cmd],
                      capture_output=True, text=True, timeout=10).stdout

    log = (root/"test.log").open("w")
    def begin():
        return sp.Popen(["freeswitch", "-nf", "-nc", "-nonat", "-nocal", "-base", str(root),
                         "-conf", str(root), "-mod", str(root), "-run", str(root),
                         "-log", str(root), "-db", str(root)], stdout=log, stderr=sp.STDOUT)

    def pending():
        if not spool.exists():
            return 0
        with sqlite3.connect(spool) as conn:
            return conn.execute("SELECT count(*) FROM pending").fetchone()[0]

    def start_db():
        return sp.Popen(["surreal", "start", "--bind", f"127.0.0.1:{dbport}", f"rocksdb://{root}/store"],
                        stdout=log, stderr=sp.STDOUT)

    def check_graph(count):
        legs = db.sql("SELECT * FROM fs_cdr")
        ids = {leg["id"] for leg in legs}
        assert len(ids) == count, len(ids)
        for table, field in (("fs_originated", "out"), ("fs_dialed", "in"), ("fs_has_leg", "out")):
            edges = db.sql(f"SELECT * FROM {table}")
            assert len(edges) == count and {edge[field] for edge in edges} == ids, table
        print("CDR and graph OK:", count, "legs")

    container = None
    server = None
    collector = None
    proc = begin()
    try:
        wait(lambda: "true" in cli("module_exists mod_surrealdb"))
        if stress:
            wait(lambda: "RUNNING" in cli("sofia status"))
            server = start_db()
            db.setup()
            if os.getenv("TEST_HEP"):
                collector = sp.Popen([os.environ["TEST_HEP"]], env={**os.environ,"SURREAL_NS":"simulation","SURREAL_DB":"traffic"})
                time.sleep(.25)
                assert collector.poll() is None, "HEP collector did not start"
            calls = traffic(root, proc, "online")
            wait(lambda: pending() == 0 and len(db.sql("SELECT id FROM fs_cdr")) == calls, 90)
            check_graph(calls)
            if collector:
                traces = db.sql("SELECT * FROM fs_sip")
                print("SIP observations:",len(traces), {t["label"] for t in traces})
                dialogs = {t["correlation"] for t in traces if t["label"]=="INVITE"}
                assert len(dialogs)==calls and dialogs=={l["sip_key"] for l in db.sql("SELECT sip_key FROM fs_history")}
                assert {"ACK","BYE","SIP 200"} <= {t["label"] for t in traces}
            server.terminate()
            server.wait(timeout=20)
            offline = time.monotonic()
            calls += traffic(root, proc, "offline")
            outage = int(os.getenv("OUTAGE_SECONDS", "30"))
            time.sleep(max(0, offline + outage - time.monotonic()))
            backlog = pending()
            print("Offline seconds:", round(time.monotonic() - offline, 2), "pending:", backlog)
            assert backlog > 0
            recovery = time.monotonic()
            server = start_db()
            wait(lambda: pending() == 0, 180)
            print("Drain seconds:", round(time.monotonic() - recovery, 2))
            check_graph(calls)
            assert len(db.sql("SELECT id FROM fs_events")) == calls * 3
            assert proc.poll() is None
            return
        print("Isolated module loaded with DB offline")
        assert "+OK" in cli("originate loopback/101/default &sleep(500)")
        wait(lambda: pending() >= 4)
        time.sleep(2)
        print("Buffered", pending(), "messages")
        proc.terminate()
        proc.wait(timeout=20)
        if os.getenv("FS_TEST_LOCAL_DB") == "1":
            server = start_db()
        else:
            container = sp.check_output(["docker","run","-d","--rm","-p",f"127.0.0.1:{dbport}:8000",
                                        "-e","SURREAL_USER","-e","SURREAL_PASS",
                                        "surrealdb/surrealdb:v4.1.6","start","--bind","0.0.0.0:8000","memory"], text=True).strip()
        time.sleep(1)
        db.setup()
        proc = begin()
        wait(lambda: proc.poll() is not None or "true" in cli("module_exists mod_surrealdb"))
        assert proc.poll() is None, proc.returncode
        wait(lambda: pending() == 0)
        rows = db.sql("SELECT * FROM fs_history")
        print("Recovered legs:",len(rows))
        assert rows and db.sql("SELECT * FROM fs_events")
        check_graph(2)
        assert "+OK" in cli('surrealdb.publish my_table {"msg":"hello"}')
        assert db.sql("SELECT * FROM my_table")[0]["msg"] == "hello"
        assert cli(r'surrealdb.publish my_table {\"msg\":\"hello\"}').startswith("-ERR")
        assert "true" in cli("module_exists mod_surrealdb")
        print("Publish and malformed JSON checks passed")
        assert "+OK" in cli("bgapi originate loopback/101/default &sleep(1000)")
        time.sleep(.25)
        assert reconcile(cli) >= 3
        time.sleep(2)
        assert reconcile(cli) == 1
        assert not db.sql("SELECT * FROM fs_channel WHERE active")
        print("Snapshot OK")
        cli("unload mod_surrealdb")
        assert "false" in cli("module_exists mod_surrealdb")
        cli("load mod_surrealdb")
        assert "+OK" in cli('surrealdb.publish my_table {"msg":"after reload"}')
        print("Reload OK")
        if server:
            check_graph(4)
            server.terminate()
            server.wait(timeout=20)
            assert "+OK" in cli("originate loopback/101/default &sleep(500)")
            wait(lambda: pending() >= 8)
            server = start_db()
            wait(lambda: pending() == 0, seconds=60)
            assert proc.poll() is None
            check_graph(6)
            print("Live reconnect OK")
    except Exception:
        print((root/"test.log").read_text(errors="replace")[-4000:].replace(secret,"***"))
        raise
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=20)
        if container:
            sp.run(["docker","stop",container],check=True)
        for child in (collector, server):
            if child:
                child.terminate()
                child.wait(timeout=20)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        test(Path(sys.argv[1]), Path(directory))
