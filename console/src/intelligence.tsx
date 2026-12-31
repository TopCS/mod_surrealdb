import { useEffect, useRef, useState } from "react";
import type { Surreal } from "surrealdb";
import { ArrowRight, Search } from "lucide-react";
import type { Leg } from "./feed";

const matches = `FROM fs_history WHERE ended >= $start AND ended <= $end
 AND ($core = "" OR core = $core) AND (caller=$phone OR destination=$phone)`;
// Deduplicate per conversation before counting. Durations remain leg metrics.
const groups = `SELECT core,call_uuid,
 math::max(IF destination=$phone {1} ELSE {0}) AS incoming,
 math::max(IF caller=$phone {1} ELSE {0}) AS outgoing,
 math::sum(duration ?? 0) AS seconds,
 math::sum(IF duration != NONE {1} ELSE {0}) AS timed,
 math::max(ended) AS last_seen ${matches} GROUP BY core,call_uuid`;
const peers = `SELECT peer,count() AS calls FROM (
 SELECT core,call_uuid,peer FROM (
 SELECT core,call_uuid,IF caller=$phone {destination} ELSE {caller} AS peer ${matches}
 ) WHERE peer AND peer!=$phone GROUP BY core,call_uuid,peer
 ) GROUP BY peer`;
const query = `SELECT count() AS calls, math::sum(incoming) AS incoming, math::sum(outgoing) AS outgoing,
 math::sum(seconds) AS seconds,math::sum(timed) AS timed,math::max(last_seen) AS last_seen
 FROM (${groups}) GROUP ALL;
 SELECT count() AS contacts FROM (${peers}) GROUP ALL;
 ${peers} ORDER BY calls DESC,peer LIMIT 20;
 SELECT * FROM (${groups}) ORDER BY last_seen DESC LIMIT 50`;
type Stats = {
  calls: number;
  incoming: number;
  outgoing: number;
  seconds: number;
  timed: number;
  last_seen: number;
};
type Rows = [
  Stats[],
  { contacts: number }[],
  { calls: number; peer: string }[],
  (Stats & Pick<Leg, "call_uuid" | "core">)[],
];

export function Intelligence({
  reader,
  core,
  initial,
  inspect,
  graph,
}: {
  reader: Surreal | null;
  core?: string;
  initial: string;
  inspect: (id: string, core?: string) => void;
  graph: (n: string, hours: string) => void;
}) {
  const [phone, setPhone] = useState(initial);
  const [hours, setHours] = useState("720");
  const [result, set] = useState<{
    rows: Rows;
    number: string;
    period: string;
  }>();
  const [error, warn] = useState("");
  const [busy, load] = useState(false);
  const started = useRef(false);
  async function search(value: string) {
    const number = value.trim();
    if (!reader || !number) return;
    setPhone(number);
    load(true);
    warn("");
    set(undefined);
    const end = Math.floor(Date.now() / 1000);
    try {
      const rows = await reader.query<Rows>(query, {
        phone: number,
        core: core || "",
        start: end - Number(hours) * 3600,
        end,
      });
      set({ rows, number, period: hours });
    } catch {
      warn(
        "Could not retrieve number history. Check the connection and try again.",
      );
    } finally {
      load(false);
    }
  }
  useEffect(() => {
    if (reader && initial && !started.current) {
      started.current = true;
      search(initial);
    }
  }, [reader]);
  const stats = result?.rows[0][0];
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          search(phone);
        }}
      >
        <label className="uuid">
          Exact number
          <input
            required
            value={phone}
            placeholder="Extension or phone number"
            onChange={(e) => setPhone(e.target.value)}
          />
        </label>
        <label>
          Period
          <select value={hours} onChange={(e) => setHours(e.target.value)}>
            <option value="24">Last 24 hours</option>
            <option value="168">Last 7 days</option>
            <option value="720">Last 30 days</option>
          </select>
        </label>
        <button className="primary" disabled={!reader || busy || !phone.trim()}>
          <Search />
          Search
        </button>
      </form>
      {busy && <p role="status">Querying history…</p>}
      {error && <p role="alert">{error}</p>}
      {result &&
        (!stats ? (
          <p>No conversations for {result.number}</p>
        ) : (
          <div className="profile">
            <header>
              <h2>
                {result.number} · Last {Number(result.period) / 24} days
              </h2>
              <button
                className="link"
                onClick={() => graph(result.number, result.period)}
              >
                Communication graph <ArrowRight />
              </button>
            </header>
            <div className="figures">
              {Object.entries({
                Conversations: stats.calls,
                Incoming: stats.incoming,
                Outgoing: stats.outgoing,
                Contacts: result.rows[1][0]?.contacts || 0,
                "Avg. leg": stats.timed
                  ? Math.round(stats.seconds / stats.timed) + " s"
                  : "—",
              }).map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <strong>{v}</strong>
                </div>
              ))}
            </div>
            <small>
              Last interaction ·{" "}
              {new Date(stats.last_seen * 1000).toLocaleString()}
            </small>
            <div className="lists">
              <div>
                <h2>Top contacts</h2>
                {result.rows[2].map((c) => (
                  <button
                    key={c.peer}
                    className="leg"
                    onClick={() => search(c.peer)}
                  >
                    {c.peer}
                    <b>{c.calls}</b>
                  </button>
                ))}
              </div>
              <div>
                <h2>Recent conversations</h2>
                {result.rows[3].map((c) => (
                  <button
                    className="leg"
                    key={c.core + ":" + c.call_uuid}
                    onClick={() => inspect(c.call_uuid, c.core)}
                  >
                    {new Date(c.last_seen * 1000).toLocaleString()}
                    <span>
                      {c.incoming
                        ? c.outgoing
                          ? "Both"
                          : "Incoming"
                        : "Outgoing"}
                    </span>
                    <ArrowRight />
                  </button>
                ))}
              </div>
            </div>
          </div>
        ))}
    </>
  );
}
