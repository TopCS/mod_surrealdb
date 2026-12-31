import { useEffect, useRef, useState } from "react";
import {
  Download,
  Maximize,
  Minus,
  Plus,
  Play,
  ArrowRight,
  RotateCcw,
} from "lucide-react";
import cytoscape from "cytoscape";
import type { Surreal } from "surrealdb";
import type { Leg } from "./feed";
import "./explorer.css";
import { Intelligence } from "./intelligence";
import { Replay } from "./replay";
import { Investigation } from "./investigation";
import { SipLadder } from "./sip";
import {
  diagnose,
  timeline,
  visibleAt,
  type Conversation,
  type Observation,
} from "./timeline";

type Link = {
  caller: string;
  destination: string;
  calls: number;
  seconds: number;
};
type Scope = {
  start: number;
  end: number;
  number: string;
  direction: string;
  cause: string;
  min: number;
  max: number;
  core: string;
  volume: number;
};
type Result = { links: Link[]; scope: Scope; limited: boolean };
const stamp = (epoch: number) => new Date(epoch * 1000).toLocaleString();
const duration = (s: number) =>
  s >= 60 ? Math.floor(s / 60) + "m " + (s % 60) + "s" : s + "s";
const where = `ended >= $start AND ended <= $end AND caller != NONE AND destination != NONE
 AND caller != "" AND destination != "" AND ($core = "" OR core = $core)
 AND ($number = "" OR string::contains(caller,$number) OR string::contains(destination,$number))
 AND ($direction = "" OR direction = $direction) AND ($cause = "" OR cause = $cause)
 AND (duration ?? 0) >= $min AND (duration ?? 0) <= $max`;
// A call can have several CDRs for the same pair. Count the group once per directed pair.
const aggregate = `SELECT * FROM (
 SELECT caller,destination,count() AS calls,math::sum(total) AS seconds FROM (
 SELECT caller,destination,core,call_uuid,math::sum(duration ?? 0) AS total FROM fs_history
 WHERE ${where} GROUP BY caller,destination,core,call_uuid
 ) GROUP BY caller,destination
) WHERE calls >= $volume ORDER BY calls DESC,caller,destination LIMIT 101`;
const initial = {
  period: "24",
  from: "",
  to: "",
  number: "",
  direction: "",
  cause: "",
  min: "0",
  max: "",
  volume: "1",
};

function elements(links: Link[], conversation?: Conversation) {
  const items: cytoscape.ElementDefinition[] = [];
  if (conversation) {
    const { legs, events } = conversation;
    const ids = new Set(legs.map((l) => l.uuid));
    for (const [index, l] of legs.entries()) {
      items.push({
        data: {
          id: l.uuid,
          title:
            (l.destination || "Unknown") + "\n" + duration(l.duration ?? 0),
          size: 86,
          color:
            l.mos != null && l.mos > 0 && l.mos < 3.5
              ? "#bb472f"
              : l.transferred
                ? "#8757bd"
                : "#127c76",
          leg: l,
        },
        position: {
          x: index ? 250 : 0,
          y: index ? (index - legs.length / 2) * 148 : 0,
        },
      });
      if (l.origin && ids.has(l.origin) && l.origin !== l.uuid)
        items.push({
          classes: "origin",
          data: {
            source: l.origin,
            target: l.uuid,
            title: "Originated",
            width: 1.6,
          },
        });
    }
    for (const e of events) {
      const [source, target] = e.pair;
      if (e.phase === "start" && ids.has(source) && ids.has(target))
        items.push({
          classes: "bridge",
          data: {
            source,
            target,
            title: "Bridge",
            width: 3,
            observation: e.at_us,
          },
        });
    }
    return items;
  }
  const totals = new Map<string, number>();
  const incoming = new Set<string>(),
    outgoing = new Set<string>();
  for (const l of links) {
    outgoing.add(l.caller);
    incoming.add(l.destination);
    for (const n of new Set([l.caller, l.destination]))
      totals.set(n, (totals.get(n) || 0) + l.calls);
  }
  const peak = Math.max(1, ...totals.values());
  for (const [n, total] of totals) {
    const color = outgoing.has(n)
      ? incoming.has(n)
        ? "#8757bd"
        : "#077f70"
      : "#3e70b6";
    items.push({
      data: {
        id: "n:" + n,
        title: n,
        size: 48 + 36 * Math.sqrt(total / peak),
        color,
        number: n,
      },
    });
  }
  for (const l of links)
    items.push({
      data: {
        source: "n:" + l.caller,
        target: "n:" + l.destination,
        title: String(l.calls),
        width: 1 + (5 * l.calls) / peak,
        link: l,
      },
    });
  return items;
}

type Pick = { number?: string; link?: Link; leg?: Leg };
function Network({
  at,
  result,
  conversation,
  selection,
  pick,
}: {
  at: number | null;
  result?: Result;
  conversation?: Conversation;
  selection: Pick;
  pick: (p: Pick) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const graph = useRef<cytoscape.Core | null>(null);
  const fit = () => graph.current?.fit(undefined, 35);
  useEffect(() => {
    const cy = cytoscape({
      container: ref.current!,
      elements: elements(result?.links || [], conversation),
      layout: conversation
        ? { name: "preset" }
        : {
            name: "cose",
            animate: false,
            randomize: true,
            idealEdgeLength: 42,
            nodeRepulsion: 4500,
            componentSpacing: 40,
          },
      minZoom: 0.03,
      maxZoom: 2,
      style: [
        {
          selector: "node",
          style: {
            label: "data(title)",
            width: "data(size)",
            height: "data(size)",
            "background-color": "data(color)",
            color: "white",
            "text-valign": "center",
            "font-size": conversation ? 13 : 19,
            "font-weight": 600,
            "text-wrap": "wrap",
            "text-max-width": "85px",
            "text-overflow-wrap": "anywhere",
          },
        },
        {
          selector: "edge",
          style: {
            label: "data(title)",
            width: "data(width)",
            "curve-style": "bezier",
            "control-point-step-size": 75,
            "target-arrow-shape": "triangle",
            "target-arrow-color": "#8ba4b4",
            "line-color": "#8ba4b4",
            "text-background-color": "white",
            "text-background-opacity": 1,
            "text-background-padding": "4px",
            "font-size": conversation ? 12 : 17,
            color: "#304657",
          },
        },
        { selector: ".origin", style: { "line-style": "dashed" } },
        { selector: ".past", style: { opacity: 0.35 } },
        { selector: ".future", style: { display: "none" } },
        {
          selector: ".bridge",
          style: { "line-color": "#10a989", "target-arrow-shape": "none" },
        },
        {
          selector: ":selected",
          style: {
            "overlay-color": "#079577",
            "overlay-opacity": 0.14,
            "overlay-padding": 7,
            "line-color": "#079577",
          },
        },
      ],
    });
    graph.current = cy;
    cy.on("tap", "node,edge", (e) => pick(e.target.data()));
    cy.on("tap", (e) => {
      if (e.target === cy) pick({});
    });
    const observer = new ResizeObserver(() => {
      cy.resize();
      fit();
    });
    observer.observe(ref.current!);
    return () => {
      observer.disconnect();
      cy.destroy();
    };
  }, [result, conversation]);
  useEffect(() => {
    if (!conversation) return;
    const cy = graph.current!;
    const frame = at === null ? null : visibleAt(conversation, at);
    cy.batch(() => {
      cy.nodes().forEach((n) => {
        n.toggleClass("future", !!frame && !frame.seen.has(n.id()));
        n.toggleClass("past", !!frame?.closed.has(n.id()));
      });
      cy.edges(".bridge").forEach((e) => {
        const visible =
          !frame ||
          [...frame.active].some(
            (b) =>
              b.at_us === e.data("observation") &&
              b.pair[0] === e.source().id() &&
              b.pair[1] === e.target().id(),
          );
        e.toggleClass("future", !visible);
      });
    });
  }, [conversation, at]);
  useEffect(() => {
    const cy = graph.current!;
    cy.elements().unselect();
    const selected = cy
      .elements()
      .filter((el) =>
        Boolean(
          (selection.link && el.data("link") === selection.link) ||
          (selection.number && el.data("number") === selection.number) ||
          (selection.leg && el.data("leg") === selection.leg),
        ),
      )
      .select();
    if (selection.link && selected.length) {
      cy.fit(selected.connectedNodes(), 55);
    } else if (!selection.leg && !selection.number) fit();
  }, [selection, result, conversation]);
  function zoom(factor: number) {
    const cy = graph.current!;
    cy.zoom({
      level: cy.zoom() * factor,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  }
  function download() {
    const a = document.createElement("a");
    a.download = "surrealswitch-graph.png";
    a.href = graph.current!.png({
      full: true,
      bg: "white",
      maxWidth: 3000,
      maxHeight: 3000,
    });
    a.click();
  }
  return (
    <div className="graph">
      <div ref={ref} className="canvas" />
      <div className="tools">
        <button title="Zoom in" onClick={() => zoom(1.25)}>
          <Plus />
        </button>
        <button title="Zoom out" onClick={() => zoom(0.8)}>
          <Minus />
        </button>
        <button title="Fit graph" onClick={fit}>
          <Maximize />
        </button>
        <button title="Export PNG" onClick={download}>
          <Download />
        </button>
      </div>
    </div>
  );
}

export function Explorer({
  reader,
  core,
  seed,
}: {
  reader: Surreal | null;
  core?: string;
  seed: Leg | null;
}) {
  const [filters, set] = useState(initial);
  const [result, show] = useState<Result>();
  const [mode, tab] = useState(seed ? "Conversation" : "Communication");
  const [phone, numberProfile] = useState("");
  const [at, seek] = useState<number | null>(null);
  const [uuid, type] = useState(seed?.call_uuid || "");
  const [conversation, detail] = useState<Conversation>();
  const [selection, pick] = useState<Pick>({});
  const [calls, list] = useState<Leg[]>([]);
  const [busy, loading] = useState(false);
  const [error, warn] = useState("");
  const request = useRef(0);
  const started = useRef(false);
  async function run(task: (db: Surreal) => Promise<() => void>) {
    if (!reader) return;
    const token = ++request.current;
    loading(true);
    warn("");
    try {
      const commit = await task(reader);
      if (token === request.current) commit();
    } catch (e) {
      if (token === request.current)
        warn(e instanceof Error ? e.message : "Query failed");
    } finally {
      if (token === request.current) loading(false);
    }
  }
  function search(f = filters) {
    const now = Math.floor(Date.now() / 1000);
    const scope = {
      start: f.period
        ? now - Number(f.period) * 3600
        : Date.parse(f.from) / 1000,
      end: f.period ? now : Date.parse(f.to) / 1000 + 59,
      core: core || "",
      min: +f.min,
      max: f.max ? +f.max : 2147483647,
      number: f.number.trim(),
      cause: f.cause.trim().toUpperCase(),
      direction: f.direction,
      volume: +f.volume,
    };
    if (!(scope.end >= scope.start) || scope.min > scope.max) {
      warn("Check the time and duration ranges.");
      return;
    }
    run(async (db) => {
      const [links] = await db.query<[Link[]]>(aggregate, scope);
      return () => {
        show({
          scope,
          links: links.slice(0, 100),
          limited: links.length > 100,
        });
        pick({});
        list([]);
      };
    });
  }
  function inspect(id: string, source = core) {
    seek(null);
    const key = id.trim();
    type(key);
    tab("Conversation");
    pick({});
    detail(undefined);
    run(async (db) => {
      const [legs] = await db.query<[Leg[]]>(
        `SELECT * FROM fs_history WHERE call_uuid = $key AND ($core = "" OR core = $core) ORDER BY started,uuid`,
        { key, core: source || "" },
      );
      const [events] = legs.length
        ? await db.query<[Observation[]]>(
            `SELECT * FROM fs_history_bridge WHERE pair[0] IN $ids OR pair[1] IN $ids ORDER BY at_us`,
            { ids: legs.map((l) => l.uuid) },
          )
        : [[]];
      return () => {
        detail({ legs, events });
        pick({ leg: legs[0] });
      };
    });
  }
  useEffect(() => {
    if (!reader || started.current) return;
    started.current = true;
    if (seed) inspect(seed.call_uuid, seed.core);
    else search();
  }, [reader]);
  function switchTo(next: string) {
    seek(null);
    request.current++;
    loading(false);
    warn("");
    pick({});
    tab(next);
    if (next === "Communication" && !result) search();
  }
  function viewCalls() {
    if (!result) return;
    run(async (db) => {
      const [rows] = await db.query<[Leg[]]>(
        `SELECT core,call_uuid,math::max(ended) AS ended FROM fs_history WHERE ${where}
   AND caller=$src AND destination=$dst GROUP BY core,call_uuid ORDER BY ended DESC LIMIT 50`,
        {
          ...result.scope,
          src: selection.link!.caller,
          dst: selection.link!.destination,
        },
      );
      return () => list(rows);
    });
  }
  const { link, number, leg } = selection;
  const diagnostic = leg && diagnose(leg);
  const links = result?.links || [];
  const related = links.filter(
    (l) => !number || l.caller === number || l.destination === number,
  );
  const total = (rows: Link[]) => rows.reduce((n, l) => n + l.calls, 0);
  const communication = mode === "Communication";
  const moments = conversation ? timeline(conversation) : [];
  const current =
    at === null ? -1 : moments.filter((e) => e.at <= at).length - 1;
  useEffect(() => {
    if (current < 0) return;
    const active = document.querySelector<HTMLElement>(
      ".explorer .moment[aria-current]",
    );
    const panel = active?.closest<HTMLElement>(".inspector");
    if (active && panel) {
      const offset =
        active.getBoundingClientRect().top - panel.getBoundingClientRect().top;
      if (offset < 0 || offset + active.offsetHeight > panel.clientHeight)
        panel.scrollTop += offset - panel.clientHeight / 2;
    }
  }, [current]);
  const valid = communication ? links.length : conversation?.legs.length;
  const input = (key: keyof typeof initial) => ({
    value: filters[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      set({ ...filters, [key]: e.target.value }),
  });
  return (
    <section className="explorer">
      <div className="modes">
        {["Communication", "Conversation", "Number Intelligence"].map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => switchTo(m)}>
            {m}
          </button>
        ))}
      </div>
      {mode === "Number Intelligence" ? (
        <Intelligence
          reader={reader}
          core={core}
          initial={phone}
          inspect={inspect}
          graph={(number, period) => {
            const next = { ...initial, number, period };
            set(next);
            tab("Communication");
            search(next);
          }}
        />
      ) : (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (communication) search();
              else inspect(uuid);
            }}
          >
            {communication ? (
              <>
                <label>
                  Period
                  <select {...input("period")}>
                    <option value="1">Last hour</option>
                    <option value="24">Last 24 hours</option>
                    <option value="168">Last 7 days</option>
                    <option value="720">Last 30 days</option>
                    <option value="">Custom</option>
                  </select>
                </label>
                {!filters.period && (
                  <>
                    <label>
                      From
                      <input
                        type="datetime-local"
                        required
                        {...input("from")}
                      />
                    </label>
                    <label>
                      Through
                      <input type="datetime-local" required {...input("to")} />
                    </label>
                  </>
                )}
                <label>
                  Number
                  <input placeholder="Any number" {...input("number")} />
                </label>
                <label>
                  Direction
                  <select {...input("direction")}>
                    <option value="">Both</option>
                    <option value="inbound">Inbound</option>
                    <option value="outbound">Outbound</option>
                  </select>
                </label>
                <label>
                  Min calls
                  <input type="number" min="1" required {...input("volume")} />
                </label>
                <details>
                  <summary>More filters</summary>
                  <div>
                    <label>
                      Min seconds
                      <input type="number" min="0" {...input("min")} />
                    </label>
                    <label>
                      Max seconds
                      <input type="number" min="0" {...input("max")} />
                    </label>
                    <label>
                      Hangup cause
                      <input placeholder="NO_ANSWER" {...input("cause")} />
                    </label>
                  </div>
                </details>
              </>
            ) : (
              <label className="uuid">
                Call UUID
                <input
                  required
                  value={uuid}
                  onChange={(e) => type(e.target.value)}
                  placeholder="Conversation UUID"
                />
              </label>
            )}
            <button
              type="submit"
              className="primary"
              disabled={busy || !reader}
            >
              <Play />
              Run
            </button>
            {communication && (
              <button
                type="button"
                title="Reset filters"
                onClick={() => {
                  set(initial);
                  search(initial);
                }}
              >
                <RotateCcw />
              </button>
            )}
          </form>
          {error && <p role="alert">{error}</p>}
          {busy && <div role="status">Querying history…</div>}
          {!communication && conversation && valid ? (
            <Investigation
              data={conversation}
              selected={leg}
              select={(leg) => pick({ leg })}
            />
          ) : null}
          {!communication && conversation && valid ? (
            <SipLadder
              key={conversation.legs[0].uuid}
              reader={reader}
              legs={conversation.legs}
            />
          ) : null}
          {valid ? (
            <div className="split">
              <div>
                <div className="legend">
                  {communication ? (
                    <>
                      <span>
                        <i style={{ background: "#077f70" }} />
                        Caller
                      </span>
                      <span>
                        <i style={{ background: "#3e70b6" }} />
                        Destination
                      </span>
                      <span>
                        <i style={{ background: "#8757bd" }} />
                        Both
                      </span>
                      {result?.limited
                        ? "Top 100 pairs"
                        : links.length + " pairs"}
                      {result && (
                        <small>
                          {" "}
                          · {stamp(result.scope.start)} –{" "}
                          {stamp(result.scope.end)}
                        </small>
                      )}
                    </>
                  ) : (
                    <>
                      <span>
                        <i />
                        Leg
                      </span>
                      <span>
                        <i style={{ background: "#8757bd" }} />
                        Transfer recorded
                      </span>
                      <span>
                        <i style={{ background: "#bb472f" }} />
                        MOS &lt; 3.5
                      </span>
                    </>
                  )}
                </div>
                <Network
                  at={at}
                  selection={selection}
                  result={communication ? result : undefined}
                  conversation={communication ? undefined : conversation}
                  pick={(p) => {
                    list([]);
                    pick(p);
                  }}
                />
                {!communication && (
                  <Replay
                    times={moments.map((m) => m.at)}
                    at={at}
                    seek={seek}
                  />
                )}
              </div>
              <div
                className="inspector"
                key={
                  link
                    ? JSON.stringify([link.caller, link.destination])
                    : number || mode
                }
              >
                {communication ? (
                  link ? (
                    <>
                      <h2>
                        {link.caller} → {link.destination}
                      </h2>
                      <dl>
                        <div>
                          <dt>Calls</dt>
                          <dd>{link.calls}</dd>
                        </div>
                        <div>
                          <dt>Leg time</dt>
                          <dd>{duration(link.seconds)}</dd>
                        </div>
                      </dl>
                      <button
                        className="link"
                        disabled={busy}
                        onClick={viewCalls}
                      >
                        View calls <ArrowRight />
                      </button>
                      {calls.length === 50 && (
                        <small>Latest 50 conversations</small>
                      )}
                      {calls.map((c) => (
                        <button
                          key={c.call_uuid}
                          className="leg"
                          onClick={() => inspect(c.call_uuid, c.core)}
                        >
                          {stamp(c.ended!)}
                          <ArrowRight />
                        </button>
                      ))}
                    </>
                  ) : (
                    <>
                      <h2>{number || "Top connections"}</h2>
                      {number && (
                        <button
                          className="link"
                          onClick={() => {
                            numberProfile(number);
                            switchTo("Number Intelligence");
                          }}
                        >
                          Number Intelligence <ArrowRight />
                        </button>
                      )}
                      {number && (
                        <dl>
                          <div>
                            <dt>Incoming</dt>
                            <dd>
                              {total(
                                related.filter((l) => l.destination === number),
                              )}
                            </dd>
                          </div>
                          <div>
                            <dt>Outgoing</dt>
                            <dd>
                              {total(
                                related.filter((l) => l.caller === number),
                              )}
                            </dd>
                          </div>
                          <div>
                            <dt>Leg time</dt>
                            <dd>
                              {duration(
                                related.reduce((n, l) => n + l.seconds, 0),
                              )}
                            </dd>
                          </div>
                        </dl>
                      )}
                      {related.map((l) => (
                        <button
                          className="leg"
                          key={JSON.stringify([l.caller, l.destination])}
                          onClick={() => {
                            list([]);
                            pick({ link: l });
                          }}
                        >
                          {l.caller} → {l.destination}
                          <b>{l.calls}</b>
                        </button>
                      ))}
                    </>
                  )
                ) : (
                  <>
                    <h2>Conversation</h2>
                    <small>{conversation?.legs[0].call_uuid}</small>
                    {leg && (
                      <dl>
                        <div>
                          <dt>Leg</dt>
                          <dd>
                            {leg.caller} → {leg.destination}
                          </dd>
                        </div>
                        <div>
                          <dt>Duration</dt>
                          <dd>
                            {leg.duration == null
                              ? "Unknown"
                              : duration(leg.duration)}
                          </dd>
                        </div>
                        <div>
                          <dt>Cause</dt>
                          <dd>{leg.cause || "Unknown"}</dd>
                        </div>
                        <div>
                          <dt>UUID</dt>
                          <dd>{leg.uuid}</dd>
                        </div>
                        {leg.transferred && <div>Transfer recorded</div>}
                        {Object.entries({
                          "SIP release": diagnostic?.release,
                          "SIP status": leg.sip_status,
                          "Progress to answer (s)":
                            diagnostic?.progressToAnswerSeconds,
                          "Connected (s)": diagnostic?.connectedSeconds,
                          Gateway: leg.gateway,
                          Codec: leg.codec,
                          MOS: leg.mos,
                          "Loss rate": leg.loss_rate,
                          "Jitter variance": leg.jitter_max_variance,
                          "RTT (ms)": leg.rtt_ms,
                          "PDD (ms)": leg.pdd_ms,
                          "Billed (s)": leg.billsec,
                        }).map(
                          ([label, v]) =>
                            v != null && (
                              <div key={label}>
                                <dt>{label}</dt>
                                <dd>{v}</dd>
                              </div>
                            ),
                        )}
                      </dl>
                    )}
                    <h2>Timeline</h2>
                    {moments.map((e, i) => (
                      <div
                        className="moment"
                        aria-current={current === i ? "step" : undefined}
                        key={i}
                      >
                        <small>{stamp(e.at)}</small>
                        {e.title}
                      </div>
                    ))}
                  </>
                )}
                {(communication && selection.link) ||
                (communication && selection.number) ? (
                  <button className="link" onClick={() => pick({})}>
                    All connections
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            !busy &&
            !error && (
              <p>
                {communication
                  ? "No matching connections"
                  : conversation
                    ? "Conversation not found"
                    : "Select a connection or enter a call UUID"}
              </p>
            )
          )}
        </>
      )}
    </section>
  );
}
