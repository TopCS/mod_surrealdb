import { useEffect, useMemo, useState } from "react";
import { Download, RefreshCw, Server, Network, PhoneCall } from "lucide-react";
import type { Surreal } from "surrealdb";
import type { Bridge, Leg, NodeRow } from "./feed";
import "./reports.css";

function mean(values: (number | undefined)[], unit = "", decimals = 1) {
  const valid = values.filter((v): v is number => Number.isFinite(v));
  return valid.length
    ? (valid.reduce((sum, n) => sum + n, 0) / valid.length).toFixed(decimals) +
        unit
    : "N/A";
}
function groups(rows: Leg[], key: (l: Leg) => string) {
  const map = new Map<string, Leg[]>();
  for (const l of rows) {
    const k = key(l);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(l);
  }
  return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
}
const mos = (l: Leg) => (l.mos && l.mos > 0 && l.mos <= 5 ? l.mos : undefined);
const loss = (l: Leg) => (l.loss_rate == null ? undefined : l.loss_rate * 100);
function metrics(rows: Leg[], quality: boolean) {
  if (quality)
    return {
      "Mean MOS": mean(rows.map(mos), "", 2),
      "Mean loss": mean(rows.map(loss), "%", 2),
      "Max jitter variance · avg": mean(rows.map((l) => l.jitter_max_variance)),
      "Mean RTT": mean(
        rows.map((l) => l.rtt_ms),
        " ms",
      ),
    };
  const answered = rows.filter((l) => l.answer && l.answer > 0);
  const known = rows.filter((l) => l.answer != null);
  const first = new Map<string, number>();
  for (const leg of rows)
    if (leg.started) {
      const key = leg.core + ":" + leg.call_uuid;
      first.set(key, Math.min(first.get(key) ?? Infinity, leg.started));
    }
  const perSecond = new Map<number, number>();
  for (const t of first.values()) perSecond.set(t, (perSecond.get(t) ?? 0) + 1);
  return {
    ASR: known.length
      ? ((100 * answered.length) / known.length).toFixed(1) + "%"
      : "N/A",
    ACD: mean(
      answered.map((l) => l.billsec),
      " s",
    ),
    PDD: mean(
      rows.map((l) => l.pdd_ms),
      " ms",
    ),
    "Peak CPS": perSecond.size ? Math.max(...perSecond.values()) : "N/A",
  };
}
const columns = [
  "uuid",
  "call_uuid",
  "core",
  "caller",
  "destination",
  "gateway",
  "direction",
  "started",
  "ended",
  "duration",
  "answer",
  "billsec",
  "cause",
  "codec",
  "mos",
  "loss_rate",
  "jitter_max_variance",
  "rtt_ms",
  "pdd_ms",
] as const;
function download(rows: Leg[]) {
  function cell(v: unknown) {
    const s = String(v ?? "");
    return (
      '"' + (/^[\s]*[=+@-]/.test(s) ? "'" : "") + s.replaceAll('"', '""') + '"'
    );
  }
  const csv = [
    columns.join(","),
    ...rows.map((row) => columns.map((c) => cell(row[c])).join(",")),
  ].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  a.download = "surrealswitch-legs.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function Histogram({
  rows,
  title,
  field,
}: {
  rows: Leg[];
  title: string;
  field: keyof Leg;
}) {
  const data = groups(rows, (l) => String(l[field] ?? "Unknown")).slice(0, 8);
  return (
    <section>
      <h2>{title}</h2>
      {data.map(([key, list]) => (
        <div className="barrow" key={key}>
          <span title={key}>{key}</span>
          <meter min={0} max={data[0][1].length} value={list.length} />
          <b>{list.length}</b>
        </div>
      ))}
    </section>
  );
}
function Heatmap({ rows }: { rows: Leg[] }) {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const cells = Array<number>(168).fill(0);
  for (const l of rows) {
    const d = new Date(l.ended! * 1000);
    cells[((d.getDay() + 6) % 7) * 24 + d.getHours()]++;
  }
  const peak = Math.max(1, ...cells);
  return (
    <section>
      <h2>Completed legs · local time</h2>
      <div className="scroll">
        <div className="heat">
          {days.map((day, d) => (
            <div key={day}>
              <span>{day}</span>
              {cells.slice(d * 24, d * 24 + 24).map((count, h) => (
                <span
                  key={h}
                  title={day + " " + h + ":00 · " + count + " legs"}
                  style={{
                    background: count
                      ? "rgba(0,135,105," + (0.2 + (0.8 * count) / peak) + ")"
                      : "#edf1f3",
                  }}
                />
              ))}
            </div>
          ))}
          <div>
            <span />
            {cells.slice(0, 24).map((_, h) => (
              <span key={h}>{h}</span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
export function Reports({
  reader,
  nodes,
  core,
  quality,
  inspect,
}: {
  reader: Surreal | null;
  nodes: NodeRow[];
  core?: string;
  quality: boolean;
  inspect: (l: Leg) => void;
}) {
  const [hours, period] = useState(24),
    [gateway, choose] = useState(""),
    [refresh, reload] = useState(0),
    [size, limit] = useState(20);
  const [report, set] = useState<{ rows: Leg[]; cut: number; end: number }>();
  const [error, warn] = useState(false);
  useEffect(() => {
    if (!reader) return;
    let disposed = false;
    const end = Math.floor(Date.now() / 1000),
      cut = end - hours * 3600;
    set(undefined);
    warn(false);
    limit(20);
    reader
      .query<[Leg[]]>(
        "SELECT * FROM fs_history WHERE ended > $start AND ended <= $end AND ($core = '' OR core=$core) ORDER BY ended DESC LIMIT 20001",
        { start: cut - hours * 3600, end, core: core || "" },
      )
      .then(([rows]) => {
        if (!disposed) set({ rows, cut, end });
      })
      .catch(() => {
        if (!disposed) warn(true);
      });
    return () => {
      disposed = true;
    };
  }, [hours, core, refresh, reader]);
  const filtered = useMemo(
    () => report?.rows.filter((l) => !gateway || l.gateway === gateway) ?? [],
    [report, gateway],
  );
  const rows = filtered.filter((l) => l.ended! > report!.cut);
  const old = metrics(
    filtered.filter((l) => l.ended! <= report!.cut),
    quality,
  );
  const gateways = [
    ...new Set(report?.rows.map((l) => l.gateway).filter(Boolean)),
  ];
  const byNode = (l: Leg) =>
    nodes.find((n) => n.core === l.core)?.hostname || l.core || "Unknown";
  const overflow = (report?.rows.length ?? 0) > 20000;
  return (
    <div className="report">
      <div className="toolbar">
        <select
          aria-label="Period"
          value={hours}
          onChange={(e) => {
            period(+e.target.value);
            choose("");
          }}
        >
          {[1, 6, 24, 168, 720].map((h) => (
            <option key={h} value={h}>
              Last {h < 24 ? h + "h" : h / 24 + "d"}
            </option>
          ))}
        </select>
        <select
          aria-label="Gateway"
          value={gateway}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">All gateways</option>
          {gateways.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <button title="Refresh report" onClick={() => reload(refresh + 1)}>
          <RefreshCw />
        </button>
        <button
          title="Export CSV"
          disabled={!rows.length || overflow}
          onClick={() => download(rows)}
        >
          <Download />
        </button>
        {report && !overflow && (
          <small>
            {rows.length} completed legs ·{" "}
            {quality
              ? rows.filter(mos).length + " with MOS"
              : rows.filter((l) => l.answer != null).length +
                " with answer data"}{" "}
            · {new Date(report.end * 1000).toLocaleString()}
          </small>
        )}
      </div>
      {error ? (
        <p>Cannot read history</p>
      ) : !report ? (
        <p>Loading report…</p>
      ) : overflow ? (
        <p>
          More than 20,000 legs across both periods. Select a shorter period or
          a node.
        </p>
      ) : !rows.length ? (
        <p>No completed legs for this period</p>
      ) : (
        <>
          <div className="metrics">
            {Object.entries(metrics(rows, quality)).map(([key, v]) => (
              <section key={key}>
                <div>
                  <span>{key}</span>
                  <strong>{v}</strong>
                  <small>Previous: {old[key as keyof typeof old]}</small>
                </div>
              </section>
            ))}
          </div>
          {!quality && <Heatmap rows={rows} />}
          <div className="breakdowns">
            <Histogram
              title={quality ? "Audio codecs" : "Hangup causes"}
              field={quality ? "codec" : "cause"}
              rows={rows}
            />
            <Histogram
              title={quality ? "Gateways" : "Top destinations"}
              field={quality ? "gateway" : "destination"}
              rows={rows}
            />
          </div>
          <section className="scroll">
            <h2>Node and gateway comparison</h2>
            <table>
              <thead>
                <tr>
                  <th>Node / gateway</th>
                  <th>Legs</th>
                  {Object.keys(old).map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {groups(
                  rows,
                  (l) => byNode(l) + " / " + (l.gateway || "Unknown"),
                ).map(([k, legs]) => (
                  <tr key={k}>
                    <td>{k}</td>
                    <td>{legs.length}</td>
                    {Object.values(metrics(legs, quality)).map((v, i) => (
                      <td key={i}>{v}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          {quality && (
            <section className="scroll">
              <h2>Leg quality · lowest MOS first</h2>
              <table>
                <thead>
                  <tr>
                    {[
                      "Caller",
                      "Destination",
                      "Codec",
                      "MOS",
                      "Loss",
                      "Jitter variance",
                      "RTT",
                      "PDD",
                    ].map((k) => (
                      <th key={k}>{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows
                    .sort((a, b) => (mos(a) ?? 9) - (mos(b) ?? 9))
                    .slice(0, size)
                    .map((l) => (
                      <tr key={l.uuid} onClick={() => inspect(l)}>
                        <td>
                          <button className="link">
                            {l.caller || "Unknown"}
                          </button>
                        </td>
                        <td>{l.destination}</td>
                        <td>{l.codec || "-"}</td>
                        <td className={(mos(l) ?? 9) < 3.5 ? "poor" : ""}>
                          {mos(l) ?? "-"}
                        </td>
                        <td>{mean([loss(l)], "%", 2)}</td>
                        <td>{l.jitter_max_variance ?? "-"}</td>
                        <td>{mean([l.rtt_ms], " ms")}</td>
                        <td>{mean([l.pdd_ms], " ms")}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {size < rows.length && (
                <button className="more" onClick={() => limit(size + 20)}>
                  Show more
                </button>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

export function Topology({
  nodes,
  online,
  legs,
  history,
  bridges,
}: {
  nodes: NodeRow[];
  online: NodeRow[];
  legs: Leg[];
  history: Leg[];
  bridges: Bridge[];
}) {
  return (
    <div className="report">
      <small>
        Live nodes · Gateway paths observed in recent completed legs
      </small>
      {nodes.length === 0 && <p>No nodes recorded</p>}
      {nodes.map((n) => {
        const paths = groups(
          history.filter((l) => l.core === n.core && l.gateway),
          (l) => l.gateway!,
        );
        return (
          <section key={n.id} className="paths">
            <div>
              <Server />
              <h2>{n.hostname}</h2>
              <small>{n.core}</small>
              <b>{online.includes(n) ? "Online" : "Stale heartbeat"}</b>
              <small>
                {n.heartbeat_at
                  ? new Date(n.heartbeat_at).toLocaleString()
                  : "No heartbeat"}
              </small>
            </div>
            <div>
              <PhoneCall />
              <h2>{legs.filter((l) => l.node === n.id).length} channels</h2>
              <small>
                {bridges.filter((l) => l.node === n.id).length} active bridges
              </small>
            </div>
            <div>
              {paths.length ? (
                paths.map(([name, rows]) => (
                  <div className="route" key={name}>
                    <Network />
                    <b>{name}</b>
                    <small>
                      {rows.length} legs · MOS {mean(rows.map(mos), "", 2)}
                    </small>
                  </div>
                ))
              ) : (
                <small>No gateway observations</small>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
