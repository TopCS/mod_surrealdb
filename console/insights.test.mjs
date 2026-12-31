import test from "node:test";
import assert from "node:assert/strict";
import { incidents, relationships } from "./src/insights-data.ts";

const legs = Array.from({ length: 6 }, (_, i) => ({
  core: "a",
  uuid: String(i),
  call_uuid: String(i),
  caller: "10",
  destination: "20",
  answer: 1,
  mos: 4.2,
}));
test("Incident comparisons use known answers and independent node baselines", () => {
  const now = legs.map((l, i) => ({
    ...l,
    answer: 0,
    mos: 3.6,
    cause: i < 3 ? "NO_ANSWER" : "USER_BUSY",
  }));
  const list = incidents(
    now,
    legs,
    [{ core: "a", id: "fs", heartbeat_at: new Date(1).toISOString() }],
    91000,
  );
  assert.deepEqual(list.map((i) => i.title).sort(), [
    "ASR drop",
    "Audio degradation",
    "Failure spike",
    "Heartbeat missing",
    "Unanswered spike",
  ]);
  assert.equal(list.find((i) => i.title === "Failure spike").rows.length, 3);
  assert.equal(
    incidents(
      now,
      legs.map((l) => ({ ...l, core: "b" })),
      [],
      1,
    ).length,
    2,
  );
  assert.deepEqual(
    incidents(
      legs.map((l) => ({ ...l, answer: undefined, mos: 0 })),
      legs,
      [],
      1,
    ),
    [],
  );
});
test("Degree, recurring components and period deltas count distinct calls", () => {
  const more = legs.map((l) => ({ ...l, caller: "20", destination: "30" }));
  const data = relationships([...legs, ...more, ...legs], [legs[0]]);
  assert.equal(data["Central numbers"][0].title, "20");
  assert.equal(data["Recurring groups"][0].score, 3);
  assert.equal(data["Period comparison"][1].score, 5);
  assert.equal(
    relationships(legs.slice(0, 1), [])["Recurring groups"].length,
    0,
  );
});
test("Loops require a transfer and ordered destinations in one conversation", () => {
  const route = legs
    .slice(0, 3)
    .map((l, i) => ({
      ...l,
      call_uuid: "x",
      transferred: true,
      started: i + 1,
      destination: i === 1 ? "30" : "20",
    }));
  assert.equal(relationships(route, [])["Possible loops"].length, 1);
  for (const field of [{ started: 1 }, { transferred: false }]) {
    assert.equal(
      relationships(
        route.map((l) => ({ ...l, ...field })),
        [],
      )["Possible loops"].length,
      0,
    );
  }
});
