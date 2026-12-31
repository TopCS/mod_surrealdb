import assert from "node:assert/strict";
import test from "node:test";
import { visibleAt, timeline, diagnose, report } from "./src/timeline.ts";

test("Investigation separates setup, progress, answer and transfer", () => {
  const leg = {
    uuid: "a",
    started: 10,
    progress: 12,
    answer: 15,
    ended: 20,
    sip_disposition: "recv_bye",
    mos: 3.1,
    transfers: [{ kind: "att_xfer", epoch: "17" }],
  };
  const result = report({ legs: [leg], events: [] });
  assert.deepEqual(
    result.timeline.map((e) => e.at),
    [10, 12, 15, 17, 20],
  );
  assert.match(result.timeline[3].title, /Attended transfer/);
  assert.deepEqual(diagnose(leg), {
    setupSeconds: 5,
    progressToAnswerSeconds: 3,
    connectedSeconds: 5,
    release: "Peer sent BYE",
    findings: ["Low MOS: 3.1"],
  });
});

test("Missing or impossible timings and hangup causes are not release evidence", () => {
  const data = diagnose({ started: 2, ended: 3, cause: "NO_ANSWER" });
  assert.equal(data.release, "Unknown");
  assert.equal(data.connectedSeconds, null);
  assert.deepEqual(data.findings, ["NO_ANSWER"]);
  assert.equal(diagnose({ started: 3, answer: 3 }).setupSeconds, 0);
  assert.equal(diagnose({ started: 3, answer: 2 }).setupSeconds, null);
});

test("Bridge intervals, reversed endpoints and backward seeks", () => {
  const data = {
    legs: [
      { uuid: "a", started: 1, ended: 10 },
      { uuid: "b", started: 2, ended: 9 },
    ],
    events: [
      { pair: ["a", "b"], phase: "start", at_us: 2500000 },
      { pair: ["b", "a"], phase: "end", at_us: 3000000 },
      { pair: ["a", "b"], phase: "start", at_us: 4000000 },
    ],
  };
  assert.equal(visibleAt(data, 1).seen.size, 1);
  assert.equal(visibleAt(data, 2.5).active.size, 1);
  assert.equal(visibleAt(data, 3).active.size, 0);
  assert.equal(visibleAt(data, 4).active.size, 1);
  assert.equal(visibleAt(data, 9).active.size, 0);
  assert.equal(visibleAt(data, 2.6).active.size, 1);
  assert.deepEqual(
    timeline(data).map((e) => e.at),
    [1, 2, 2.5, 3, 4, 9, 10],
  );
});
test("No answer and missing start do not imply a bridge", () => {
  const data = {
    legs: [
      { uuid: "a", started: 1, ended: 3, cause: "NO_ANSWER" },
      { uuid: "b", ended: 4 },
    ],
    events: [],
  };
  assert.equal(visibleAt(data, 2).active.size, 0);
  assert.deepEqual([...visibleAt(data, 4).seen], ["a"]);
  assert.deepEqual(
    timeline(data).map((e) => e.at),
    [1, 3, 4],
  );
});
