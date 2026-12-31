import { useState } from "react";
import type { Surreal } from "surrealdb";
import type { Leg } from "./feed";
import { ArrowRight, ArrowLeft, RefreshCw } from "lucide-react";

type Message = {
  at_us: number;
  label: string;
  src: string;
  dst: string;
  summary: string;
  correlation: string;
};
export function SipLadder({
  reader,
  legs,
}: {
  reader?: Surreal | null;
  legs: Leg[];
}) {
  const [rows, set] = useState<Message[]>();
  const [busy, loading] = useState(false);
  const [error, warn] = useState(false);
  const [selected, pick] = useState(0);
  const [raw, toggle] = useState(false);
  const [leg, filter] = useState("");
  const keys = legs.map((l) => l.sip_key).filter(Boolean);
  async function load() {
    if (!reader || busy || !keys.length) return;
    loading(true);
    warn(false);
    pick(0);
    try {
      const [messages] = await reader.query<[Message[]]>(
        "SELECT at_us,src,dst,label,summary,correlation FROM fs_sip WHERE correlation IN $keys ORDER BY at_us LIMIT 501",
        { keys },
      );
      set(messages);
    } catch {
      warn(true);
    } finally {
      loading(false);
    }
  }
  const visible = (rows || [])
    .slice(0, 500)
    .filter((row) => !leg || row.correlation === leg);
  const endpoints = Array.from(
    new Set(visible.flatMap((row) => [row.src, row.dst])),
  );
  const item = visible[selected];
  return (
    <details
      className="sip"
      onToggle={(e) => {
        if (e.currentTarget.open && !rows) void load();
      }}
    >
      <summary>SIP Ladder</summary>
      {!keys.length ? (
        <p>No SIP correlation keys for these legs.</p>
      ) : (
        <>
          <header>
            <select
              aria-label="SIP leg"
              value={leg}
              onChange={(e) => {
                filter(e.target.value);
                pick(0);
              }}
            >
              <option value="">All captured legs</option>
              {legs.map(
                (l, i) =>
                  l.sip_key && (
                    <option key={l.uuid} value={l.sip_key}>
                      #{i + 1} {l.destination}
                    </option>
                  ),
              )}
            </select>
            <button aria-pressed={!raw} onClick={() => toggle(false)}>
              Ladder
            </button>
            <button aria-pressed={raw} onClick={() => toggle(true)}>
              Message summaries
            </button>
            <button
              disabled={busy || !reader}
              title="Refresh SIP"
              onClick={load}
            >
              <RefreshCw />
            </button>
          </header>
          {busy ? (
            <p>Loading SIP…</p>
          ) : error ? (
            <p role="alert">SIP history unavailable</p>
          ) : !item ? (
            <p>No captured messages for this selection.</p>
          ) : (
            <>
              {rows && rows.length > 500 && <p>First 500 messages shown</p>}
              <div className="sip-scroll">
                <div
                  style={{ minWidth: raw ? 320 : 130 + endpoints.length * 180 }}
                >
                  {!raw && (
                    <div className="sip-peers">
                      {endpoints.map((n) => (
                        <b key={n}>{n}</b>
                      ))}
                    </div>
                  )}
                  {visible.map((row, i) => {
                    const a = endpoints.indexOf(row.src),
                      b = endpoints.indexOf(row.dst);
                    const tracks = endpoints.length;
                    return (
                      <button
                        key={i}
                        aria-pressed={i === selected}
                        onClick={() => pick(i)}
                      >
                        <time>
                          {new Date(row.at_us / 1000)
                            .toISOString()
                            .slice(11, 23)}
                        </time>
                        {raw ? (
                          <code>
                            {row.label} · {row.src} → {row.dst}
                          </code>
                        ) : (
                          <span
                            className="sip-lines"
                            style={{ backgroundSize: 100 / tracks + "% 100%" }}
                          >
                            <span
                              style={{
                                left:
                                  ((Math.min(a, b) + 0.5) * 100) / tracks + "%",
                                width: (Math.abs(a - b) * 100) / tracks + "%",
                              }}
                            >
                              {a > b && <ArrowLeft />}
                              <b>{row.label}</b>
                              {a < b && <ArrowRight />}
                            </span>
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
              <pre>
                {new Date(item.at_us / 1000).toISOString()} · {item.src} →{" "}
                {item.dst}
                {"\n"}
                {item.summary}
              </pre>
            </>
          )}
        </>
      )}
    </details>
  );
}
