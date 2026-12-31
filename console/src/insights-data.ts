import type { Leg, NodeRow } from "./feed";

export type Finding = {
  title: string;
  detail: string;
  rows: Leg[];
  score: number;
  urgent?: boolean;
};
function group<T>(rows: T[], key: (r: T) => string) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(row);
  }
  return map;
}
const call = (l: Leg) => JSON.stringify([l.core, l.call_uuid || l.uuid]);
const rank = (items: Finding[]) =>
  items.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
const quality = (l: Leg) => l.mos != null && l.mos > 0 && l.mos <= 5;
const mean = (rows: Leg[]) =>
  rows.reduce((total, row) => total + row.mos!, 0) / rows.length;
const unanswered = (l: Leg) =>
  ["NO_ANSWER", "NO_USER_RESPONSE"].includes(l.cause || "");
const failed = (l: Leg) =>
  !!l.cause &&
  !unanswered(l) &&
  !["NORMAL_CLEARING", "ORIGINATOR_CANCEL", "LOSE_RACE"].includes(l.cause);

export function incidents(
  current: Leg[],
  previous: Leg[],
  nodes: NodeRow[],
  now: number,
) {
  const alerts: Finding[] = [];
  const past = group(previous, (l) => l.core || "");
  const recent = group(current, (l) => l.core || "");
  for (const n of nodes) {
    const last = Date.parse(n.heartbeat_at || "");
    if (!Number.isFinite(last) || now - last > 90000)
      alerts.push({
        title: "Heartbeat missing",
        detail:
          (n.hostname || n.id) +
          " · " +
          (last
            ? "Last seen " + new Date(last).toLocaleString()
            : "No heartbeat"),
        rows: [...(recent.get(n.core) || []), ...(past.get(n.core) || [])],
        score: Infinity,
        urgent: true,
      });
  }
  for (const [core, rows] of recent) {
    const prior = past.get(core) || [];
    const node =
      nodes.find((n) => n.core === core)?.hostname || core || "Unknown node";
    function add(title: string, detail: string, rows: Leg[]) {
      alerts.push({
        title,
        detail: node + " · " + detail,
        rows,
        score: rows.length,
      });
    }
    for (const [title, match] of [
      ["Failure spike", failed],
      ["Unanswered spike", unanswered],
    ] as const) {
      const affected = rows.filter(match),
        before = prior.filter(match).length;
      if (affected.length >= Math.max(3, 2 * before))
        add(title, before + " → " + affected.length + " legs", affected);
    }
    const known = rows.filter((l) => l.answer != null),
      base = prior.filter((l) => l.answer != null);
    const asr = (legs: Leg[]) =>
      (100 * legs.filter((l) => l.answer! > 0).length) / legs.length;
    if (
      known.length >= 5 &&
      base.length >= 5 &&
      asr(base) - asr(known) >= 20 - 1e-8
    )
      add(
        "ASR drop",
        asr(base).toFixed(1) + "% → " + asr(known).toFixed(1) + "%",
        known.filter((l) => l.answer === 0),
      );
    const sample = rows.filter(quality),
      baseline = prior.filter(quality);
    if (
      sample.length >= 3 &&
      (mean(sample) < 3.5 ||
        (baseline.length >= 3 && mean(baseline) - mean(sample) >= 0.5))
    )
      add(
        "Audio degradation",
        "MOS " +
          (baseline.length >= 3 ? mean(baseline).toFixed(2) + " → " : "") +
          mean(sample).toFixed(2),
        sample.sort((a, b) => a.mos! - b.mos!),
      );
  }
  return rank(alerts);
}

function pairs(rows: Leg[]) {
  return group(
    rows.filter((l) => l.caller && l.destination && l.caller !== l.destination),
    (l) => JSON.stringify([l.caller, l.destination].sort()),
  );
}
const count = (rows: Leg[]) => new Set(rows.map(call)).size;
export function relationships(rows: Leg[], previous: Leg[]) {
  const edges = pairs(rows),
    old = pairs(previous);
  const byNumber = new Map<string, Leg[]>(),
    neighbors = new Map<string, Set<string>>();
  const changes: Finding[] = [],
    groups: Finding[] = [],
    loops: Finding[] = [];
  for (const key of new Set([...edges.keys(), ...old.keys()])) {
    const [a, b] = JSON.parse(key) as string[];
    const legs = edges.get(key) || [],
      prior = old.get(key) || [];
    const now = count(legs),
      before = count(prior);
    changes.push({
      title: a + " ↔ " + b,
      detail: before + " → " + now + " calls",
      score: Math.abs(now - before),
      rows: [...legs, ...prior],
    });
    if (!now) continue;
    for (const [n, peer] of [
      [a, b],
      [b, a],
    ]) {
      if (!byNumber.has(n)) byNumber.set(n, []);
      for (const leg of legs) byNumber.get(n)!.push(leg);
      if (now < 2) continue;
      if (!neighbors.has(n)) neighbors.set(n, new Set());
      neighbors.get(n)!.add(peer);
    }
  }
  const central = Array.from(byNumber, ([title, legs]) => {
    const score = new Set(
      legs.map((l) => (l.caller === title ? l.destination : l.caller)),
    ).size;
    return {
      title,
      score,
      detail: score + (score === 1 ? " peer" : " peers") + " · Calls: " + count(legs),
      rows: legs,
    };
  });
  const visited = new Set<string>();
  for (const n of neighbors.keys()) {
    if (visited.has(n)) continue;
    const members = new Set([n]),
      evidence: Leg[] = [];
    for (const member of members) {
      visited.add(member);
      for (const peer of neighbors.get(member)!) {
        members.add(peer);
        if (member < peer)
          for (const leg of edges.get(JSON.stringify([member, peer]))!)
            evidence.push(leg);
      }
    }
    groups.push({
      title: [...members].sort().join(" · "),
      score: members.size,
      detail: members.size + " numbers · " + count(evidence) + " calls",
      rows: evidence,
    });
  }
  const routes = new Map<string, Leg[]>();
  for (const legs of group(rows, call).values()) {
    if (
      !legs.some((l) => l.transferred) ||
      legs.length < 2 ||
      legs.some((l) => !l.started || !l.destination)
    )
      continue;
    legs.sort((a, b) => a.started! - b.started!);
    if (legs.some((l, i) => i > 0 && l.started === legs[i - 1].started))
      continue;
    const path = legs
      .map((l) => l.destination!)
      .filter((n, i, all) => n !== all[i - 1]);
    if (path.length < 2) continue;
    const title = path.join(" → ");
    if (!routes.has(title)) routes.set(title, []);
    routes.get(title)!.push(...legs);
    if (new Set(path).size < path.length)
      loops.push({
        title,
        detail: "Repeated destination · " + legs.length + " legs",
        score: legs.length,
        rows: legs,
      });
  }
  const transfers = Array.from(routes, ([title, rows]) => ({
    title,
    detail: "Calls: " + count(rows),
    rows,
    score: count(rows),
  }));
  return {
    "Central numbers": rank(central),
    "Recurring groups": rank(groups),
    "Transfer paths": rank(transfers),
    "Possible loops": rank(loops),
    "Period comparison": rank(changes),
  };
}
