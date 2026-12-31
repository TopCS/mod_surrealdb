import { Surreal, Table } from "surrealdb";
import { useEffect, useState } from "react";

export interface Login {
  url: string;
  namespace: string;
  database: string;
  login: string;
  pass: string;
}
const proxied = import.meta.env.VITE_CONSOLE_PROXY === "true";
export const defaults: Login = {
  url: proxied
    ? `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/rpc`
    : import.meta.env.VITE_DB_URL || "ws://127.0.0.1:18000/rpc",
  namespace: proxied ? "test" : "simulation",
  database: proxied ? "test" : "traffic",
  login: proxied ? "viewer" : "lab",
  pass: import.meta.env.DEV ? import.meta.env.VITE_LAB_PASSWORD || "" : "",
};
type Clock = [number, number];
interface Row {
  id: string;
  clock?: Clock;
}
export interface NodeRow extends Row {
  hostname: string;
  heartbeat_at?: string;
  core: string;
}
export interface Leg extends Row {
  uuid: string;
  call_uuid: string;
  node: string;
  caller?: string;
  destination?: string;
  direction?: string;
  state: string;
  active: boolean;
  cause?: string;
  started?: number;
  ended?: number;
  duration?: number;
  origin?: string;
  transferred?: boolean;
  transfers?: { epoch: string; kind: string }[];
  progress?: number;
  sip_disposition?: string;
  sip_status?: string;
  sip_key?: string;
  gateway?: string;
  codec?: string;
  mos?: number;
  loss_rate?: number;
  jitter_max_variance?: number;
  rtt_ms?: number;
  pdd_ms?: number;
  answer?: number;
  billsec?: number;
  core?: string;
}
export interface Bridge extends Row {
  node: string;
  pair: [string, string];
  active: boolean;
}
interface Data {
  fs_node: NodeRow[];
  fs_channel: Leg[];
  fs_live_bridge: Bridge[];
  fs_history: Leg[];
  fs_history_bridge: (Bridge & { phase: string; at_us: number })[];
}
const empty: Data = {
  fs_node: [],
  fs_channel: [],
  fs_live_bridge: [],
  fs_history: [],
  fs_history_bridge: [],
};
const queries = {
  fs_node: "SELECT * FROM fs_node",
  fs_channel: "SELECT * FROM fs_channel WHERE active",
  fs_live_bridge: "SELECT * FROM fs_live_bridge WHERE active",
  fs_history: "SELECT * FROM fs_history ORDER BY ended DESC LIMIT 500",
  fs_history_bridge:
    "SELECT * FROM fs_history_bridge ORDER BY at_us DESC LIMIT 1000",
};
type Collection = keyof Data;
const tables = Object.keys(queries) as Collection[];
type Raw = Record<string, unknown>;

export function useFeed(login: Login | null) {
  const [reader, setReader] = useState<Surreal | null>(null);
  const [data, setData] = useState<Data>(empty);
  const [status, setStatus] = useState("Connecting");
  useEffect(() => {
    setData(empty);
    setReader(null);
    if (!login) return;
    let disposed = false,
      db: Surreal | undefined,
      retry = 0,
      flush = 0,
      renew = 0;
    async function connect() {
      const client = new Surreal();
      db = client;
      let ready = false;
      const maps = new Map(tables.map((t) => [t, new Map<string, Raw>()]));
      const events: Array<() => void> = [];
      function publish() {
        if (disposed || db !== client) return;
        for (const [table, field, size] of [
          ["fs_history", "ended", 500],
          ["fs_history_bridge", "at_us", 1000],
        ] as const) {
          const history = maps.get(table)!;
          if (history.size > size) {
            const sorted = [...history.values()].sort(
              (a, b) => Number(b[field]) - Number(a[field]),
            );
            sorted.slice(size).forEach((row) => history.delete(String(row.id)));
          }
        }
        setData(
          Object.fromEntries(
            tables.map((t) => [t, [...maps.get(t)!.values()]]),
          ) as unknown as Data,
        );
      }
      function apply(t: Collection, key: string, value?: Raw) {
        const rows = maps.get(t)!;
        const prev = rows.get(key)?.clock as Clock | undefined;
        const next = value?.clock as Clock | undefined;
        if (
          prev &&
          next &&
          (prev[0] > next[0] || (prev[0] === next[0] && prev[1] > next[1]))
        )
          return;
        if (!value || value.active === false) rows.delete(key);
        else
          rows.set(key, {
            ...value,
            id: key,
            core:
              t === "fs_node"
                ? String((value.id as { id: string }).id)
                : value.core,
            node: value.node ? String(value.node) : undefined,
            heartbeat_at: value.heartbeat_at
              ? String(value.heartbeat_at)
              : undefined,
          });
      }
      function restart() {
        if (disposed || db !== client) return;
        db = undefined;
        clearTimeout(renew);
        void client.close().catch(() => {});
        setStatus(ready ? "Reconnecting" : "Connection failed");
        retry = window.setTimeout(connect, 4000);
      }
      try {
        await client.connect(login!.url, { reconnect: false });
        if (disposed) return;
        const { namespace, database, pass } = login!;
        await client.use({ namespace, database });
        await client.signin({
          namespace,
          database,
          access: "console",
          variables: { login: login!.login, pass },
        });
        client.subscribe("disconnected", restart);
        // Subscribe before reading the snapshot so no changes fall between the two.
        for (const t of tables) {
          const sub = await client.live<Raw>(new Table(t));
          sub.subscribe((msg) => {
            if (msg.action === "KILLED") {
              restart();
              return;
            }
            const event = () =>
              apply(
                t,
                String(msg.recordId),
                msg.action === "DELETE" ? undefined : msg.value,
              );
            if (!ready) events.push(event);
            else {
              event();
              if (!flush)
                flush = window.setTimeout(() => {
                  flush = 0;
                  publish();
                }, 60);
            }
          });
        }
        const snapshot = await client.query<Raw[][]>(
          Object.values(queries).join(";"),
        );
        if (disposed || db !== client) return;
        tables.forEach((t, i) =>
          snapshot[i].forEach((row) => apply(t, String(row.id), row)),
        );
        events.splice(0).forEach((e) => e());
        ready = true;
        publish();
        setReader(client);
        setStatus("Live");
        renew = window.setTimeout(restart, 55 * 60 * 1000);
      } catch (error) {
        console.warn(
          "Feed unavailable",
          error instanceof Error ? error.message : "",
        );
        restart();
      }
    }
    setStatus("Connecting");
    void connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      clearTimeout(renew);
      clearTimeout(flush);
      void db?.close().catch(() => {});
    };
  }, [login]);
  return { data, status, reader };
}
