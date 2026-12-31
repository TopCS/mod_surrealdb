import type { Leg } from "./feed";

export type Observation = { pair: string[]; phase: string; at_us: number };
export type Conversation = { legs: Leg[]; events: Observation[] };
export function diagnose(l: Leg) {
  const { started, answer, ended, progress } = l;
  const elapsed = (a?: number, b?: number) => (a && b && b >= a ? b - a : null);
  const findings: string[] = [];
  if (l.cause && l.cause !== "NORMAL_CLEARING") findings.push(l.cause);
  if (answer === 0 && !findings.length) findings.push("Not answered");
  if (l.mos != null && l.mos < 3.5) findings.push("Low MOS: " + l.mos);
  if (
    started &&
    ended &&
    (ended < started || (answer && (answer < started || answer > ended)))
  )
    findings.push("Inconsistent timestamps");
  const release: Record<string, string> = {
    recv_bye: "Peer sent BYE",
    send_bye: "FreeSWITCH sent BYE",
    recv_cancel: "Peer sent CANCEL",
    send_cancel: "FreeSWITCH sent CANCEL",
    recv_refuse: "Peer rejected",
    send_refuse: "FreeSWITCH rejected",
  };
  return {
    setupSeconds: elapsed(started, answer),
    progressToAnswerSeconds: elapsed(progress, answer),
    connectedSeconds: elapsed(answer, ended),
    release: release[l.sip_disposition || ""] ?? "Unknown",
    findings,
  };
}

export function report(data: Conversation) {
  return {
    call: data.legs[0]?.call_uuid,
    legs: data.legs.map((leg) => ({ ...leg, id: undefined, ...diagnose(leg) })),
    bridges: data.events.map(({ pair, phase, at_us }) => ({
      pair,
      phase,
      at_us,
    })),
    timeline: timeline(data),
  };
}

export function timeline({ legs, events }: Conversation) {
  const names = new Map(
    legs.map((l, i) => [
      l.uuid,
      "#" + (i + 1) + " " + (l.destination || l.uuid.slice(0, 8)),
    ]),
  );
  return [
    ...legs.flatMap((l) => [
      { at: l.started || 0, title: "Start " + names.get(l.uuid) },
      { at: l.progress || 0, title: "Progress " + names.get(l.uuid) },
      { at: l.answer || 0, title: "Answer " + names.get(l.uuid) },
      ...(l.transfers || []).map((t) => ({
        at: Number(t.epoch),
        title:
          (t.kind === "bl_xfer" ? "Blind transfer " : "Attended transfer ") +
          names.get(l.uuid),
      })),
      {
        at: l.ended || 0,
        title: [
          "End " + names.get(l.uuid),
          l.cause,
          l.sip_disposition,
          l.sip_status && "SIP " + l.sip_status,
        ]
          .filter(Boolean)
          .join(" · "),
      },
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
    .filter((e) => Number.isFinite(e.at) && e.at > 0)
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
