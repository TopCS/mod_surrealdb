"""Loopback-only SIPp load generator for the disposable stress image."""
import csv
import math
import os
import re
from pathlib import Path
import subprocess


profile = """
<configuration name="sofia.conf"><profiles><profile name="lab"><settings>
<param name="sip-ip" value="127.0.0.1"/>
<param name="rtp-ip" value="127.0.0.1"/>
<param name="sip-port" value="5060"/>
<param name="auth-calls" value="false"/>
<param name="context" value="default"/>
<param name="dialplan" value="XML"/>
<param name="inbound-codec-prefs" value="PCMU"/>
<param name="outbound-codec-prefs" value="PCMU"/>
</settings></profile></profiles></configuration>
"""


def traffic(root, switch, phase):
    cps = int(os.getenv("CPS", "10"))
    calls = int(os.getenv("CALLS", "100"))
    if not (1 <= cps <= 25 and 1 <= calls <= 1000):
        raise ValueError("Expected CPS 1..25 and CALLS 1..1000")
    folder = root / phase
    folder.mkdir()
    command = ["sipp", "127.0.0.1:5060", "-sn", "uac", "-i", "127.0.0.1",
               "-p", "5062", "-s", "101", "-r", str(cps), "-m", str(calls),
               "-l", "80", "-d", "2000", "-nostdin", "-trace_stat", "-stf", "stats.csv",
               "-trace_rtt", "-rtt_freq", "1", "-timeout", str(30 + calls // cps)]
    result = subprocess.run(command, cwd=folder, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True, timeout=60 + calls // cps)
    if result.returncode:
        raise RuntimeError(result.stdout[-2500:])
    with (folder / "stats.csv").open() as stream:
        stats = list(csv.DictReader(stream, delimiter=";"))[-1]
    with next(folder.glob("*rtt.csv")).open() as stream:
        samples = csv.reader(stream, delimiter=";")
        next(samples)
        times = sorted(float(row[1]) for row in samples)
    assert len(times) == calls and int(stats["SuccessfulCall(C)"]) == calls, stats
    status = Path(f"/proc/{switch.pid}/status").read_text()
    peak = int(status.split("VmHWM:")[1].split()[0])
    concurrency = max(map(int, re.findall(r"Peak was (\d+) calls?", result.stdout)))
    print(phase, "calls", calls, "target CPS", cps, "mean CPS", stats["CallRate(C)"],
          "peak calls", concurrency,
          "p50/p95 ms", times[math.ceil(calls * .5)-1], times[math.ceil(calls * .95)-1],
          "FreeSWITCH peak MiB", round(peak / 1024, 1))
    return calls
