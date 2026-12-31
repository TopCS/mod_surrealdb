import type { Leg } from "./feed";

export type Observation = { pair: string[]; phase: string; at_us: number };
export type Conversation = { legs: Leg[]; events: Observation[] };
export function timeline({ legs, events }: Conversation) {
  const names = new Map(
    legs.map((l) => [l.uuid, l.destination || l.uuid.slice(0, 8)]),
  );
  return [
    ...legs.flatMap((l) => [
      { at: l.started || 0, title: "Start " + names.get(l.uuid) },
      { at: l.ended || 0, title: "End " + names.get(l.uuid) },
    ]),
    ...events.map((e) => ({
      at: e.at_us / 1e6,
      title:
        "Bridge " +
        e.phase +
        " · " +
        e.pair.map((u) => names.get(u) || u.slice(0, 8)).join(" ↔ "),
    })),
  ]
    .filter((e) => e.at > 0)
    .sort((a, b) => a.at - b.at);
}

// Rebuild from ordered observations so backward seeks don't inherit later state.
export function visibleAt({ legs, events }: Conversation, at: number) {
  const seen = legs.filter((l) => l.started && l.started <= at);
  const closed = new Set(
    seen.filter((l) => l.ended && l.ended <= at).map((l) => l.uuid),
  );
  const active = new Map<string, Observation>();
  for (const e of events) {
    if (e.at_us / 1e6 > at) break;
    const key = JSON.stringify([...e.pair].sort());
    if (e.phase === "start" && !e.pair.some((id) => closed.has(id)))
      active.set(key, e);
    else active.delete(key);
  }
  return {
    seen: new Set(seen.map((l) => l.uuid)),
    closed,
    active: new Set(active.values()),
  };
}
