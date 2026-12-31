import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  RefreshCw,
  TriangleAlert,
  CheckCircle2,
} from "lucide-react";
import type { Surreal } from "surrealdb";
import type { Leg, NodeRow } from "./feed";
import { incidents, relationships, type Finding } from "./insights-data";
import "./insights.css";

type Snapshot = { current: Leg[]; previous: Leg[]; at: number };
export function Insights({
  reader,
  nodes,
  incident,
  core,
  inspect,
}: {
  reader?: Surreal;
  nodes: NodeRow[];
  incident: boolean;
  core?: string;
  inspect: (l: Leg) => void;
}) {
  const [minutes, period] = useState(incident ? 15 : 1440);
  const [snapshot, set] = useState<Snapshot>();
  const [error, warn] = useState("");
  const [revision, refresh] = useState(0);
  const [filter, search] = useState("");
  const [tab, choose] = useState("Central numbers");
  const [selected, pick] = useState("");
  const [size, limit] = useState(25);
  const [detailSize, expand] = useState(20);
  useEffect(() => {
    if (!reader) return;
    let active = true;
    let timer: number;
    async function read() {
      const at = Math.floor(Date.now() / 1000),
        cut = at - minutes * 60;
      try {
        const [rows] = await reader!.query<[Leg[]]>(
          "SELECT uuid,call_uuid,core,caller,destination,started,ended,answer,mos,cause,transferred FROM fs_history WHERE ended > $start AND ended <= $end AND ($core = '' OR core=$core) ORDER BY ended DESC LIMIT 20001",
          { start: cut - minutes * 60, end: at, core: core || "" },
        );
        if (!active) return;
        if (rows.length > 20000) {
          set(undefined);
          warn("Over 20,000 legs. Choose a shorter period or a single node.");
          return;
        }
        warn("");
        set({
          at,
          current: rows.filter((l) => l.ended! > cut),
          previous: rows.filter((l) => l.ended! <= cut),
        });
      } catch {
        if (active)
          warn(
            "History unavailable. Check the connection and viewer permissions.",
          );
      } finally {
        if (active && incident) timer = window.setTimeout(read, 60000);
      }
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [reader, core, minutes, revision, incident]);
  const groups = useMemo((): Record<string, Finding[]> => {
    if (!snapshot) return {};
    if (incident)
      return {
        Incidents: incidents(
          snapshot.current,
          snapshot.previous,
          nodes,
          snapshot.at * 1000,
        ),
      };
    return relationships(snapshot.current, snapshot.previous);
  }, [snapshot, incident, incident ? nodes : null]);
  const items = groups[incident ? "Incidents" : tab] || [];
  const hits = items.filter(
    (item) =>
      item.title.includes(filter) ||
      item.rows.some(
        (l) => l.caller?.includes(filter) || l.destination?.includes(filter),
      ),
  );
  const key = (item: Finding) =>
    item.title +
    "|" +
    (item.rows[0]?.core || item.detail) +
    "|" +
    (tab === "Possible loops" ? item.rows[0]?.call_uuid : "");
  const focus = hits.find((item) => key(item) === selected) || hits[0];
  const date = (t: number) => new Date(t * 1000).toLocaleString();
  return (
    <section className="insights">
      <header>
        <select
          aria-label="Comparison window"
          value={minutes}
          onChange={(e) => {
            set(undefined);
            warn("");
            period(Number(e.target.value));
            pick("");
          }}
        >
          {[5, 15, 60, 360, 1440, 10080].map((m) => (
            <option key={m} value={m}>
              {m < 60
                ? m + " min"
                : m < 1440
                  ? m / 60 + (m === 60 ? " hour" : " hours")
                  : m / 1440 + (m === 1440 ? " day" : " days")}
            </option>
          ))}
        </select>
        <input
          placeholder="Filter by number"
          aria-label="Filter by number"
          value={filter}
          onChange={(e) => {
            search(e.target.value);
            pick("");
          }}
        />
        <button
          title="Refresh"
          disabled={!reader}
          onClick={() => {
            set(undefined);
            warn("");
            refresh((r) => r + 1);
          }}
        >
          <RefreshCw />
        </button>
        {snapshot && (
          <small>
            Previous {snapshot.previous.length} · Current{" "}
            {snapshot.current.length} legs · {date(snapshot.at)}
          </small>
        )}
      </header>
      {!reader || error ? (
        <p role="alert">{error || "Waiting for connection"}</p>
      ) : !snapshot ? (
        <p role="status">Reading history…</p>
      ) : (
        <>
          {!incident && (
            <div className="insight-tabs">
              {Object.entries(groups).map(([name, list]) => (
                <button
                  key={name}
                  aria-pressed={tab === name}
                  onClick={() => {
                    choose(name);
                    pick("");
                    limit(25);
                    expand(20);
                  }}
                >
                  {name} <em>{list.length}</em>
                </button>
              ))}
            </div>
          )}
          {!focus ? (
            <p className="clear-state">
              <CheckCircle2 />
              {filter
                ? "No matching numbers"
                : incident
                  ? "No incidents detected in this window"
                  : "No matching relationships"}
            </p>
          ) : (
            <div className="findings">
              <div>
                {hits.slice(0, size).map((item) => (
                  <button
                    key={key(item)}
                    className="finding-row"
                    aria-pressed={focus === item}
                    onClick={() => {
                      pick(key(item));
                      expand(20);
                    }}
                  >
                    {incident && (
                      <TriangleAlert
                        color={item.urgent ? "#b13629" : "#b97015"}
                      />
                    )}
                    <span>
                      <b>{item.title}</b>
                      <small>{item.detail}</small>
                      {!incident && item.score > 0 && (
                        <i
                          style={{
                            width: (100 * item.score) / hits[0].score + "%",
                          }}
                        />
                      )}
                    </span>
                  </button>
                ))}
                {size < hits.length && (
                  <button className="link" onClick={() => limit(size + 25)}>
                    Show more
                  </button>
                )}
              </div>
              <div className="evidence">
                <h2>{focus.title}</h2>
                <small>{focus.detail}</small>
                <h3>
                  {focus.urgent ? "Recent" : "Related"} legs ·{" "}
                  {focus.rows.length}
                </h3>
                {focus.rows.slice(0, detailSize).map((l) => (
                  <button key={l.uuid} onClick={() => inspect(l)}>
                    <span>
                      <b>
                        {l.caller || "?"} → {l.destination || "?"}
                      </b>
                      <small>
                        {date(l.ended!)} · {l.cause || "Unknown"}
                        {l.mos != null ? " · MOS " + l.mos : ""}
                      </small>
                    </span>
                    <ArrowUpRight />
                  </button>
                ))}
                {detailSize < focus.rows.length && (
                  <button
                    className="link"
                    onClick={() => expand(detailSize + 20)}
                  >
                    More legs
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
