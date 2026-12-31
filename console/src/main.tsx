import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AudioLines,
  BellRing,
  Share2,
  LayoutDashboard,
  PhoneCall,
  Workflow,
  History,
  Server,
  Radio,
  ArrowLeftRight,
  Search,
  ChevronRight,
  Settings2,
  X,
  PhoneIncoming,
  PhoneOutgoing,
  ArrowUpRight,
  LogOut,
  Menu,
  Activity,
  Network,
  ChartNoAxesCombined,
  AudioWaveform,
} from "lucide-react";
import { defaults, useFeed, type Login, type Leg } from "./feed";
import { Traffic, States, Graph, label, colors, type Sample } from "./visuals";
import "@fontsource-variable/inter";
import "./style.css";

import { Explorer } from "./explorer";
import { Insights } from "./insights";
import { Reports, Topology } from "./reports";
const pages = [
  "Overview",
  "Live calls",
  "Graph Explorer",
  "History",
  "Voice Quality",
  "Traffic Analytics",
  "Network Topology",
  "Incident Center",
  "Relationship Intelligence",
];
const icons = [
  LayoutDashboard,
  PhoneCall,
  Workflow,
  History,
  AudioWaveform,
  ChartNoAxesCombined,
  Network,
  BellRing,
  Share2,
];
const time = (n: number) => new Date(n).toLocaleTimeString("en-GB");
function Connection({ onLogin }: { onLogin: (l: Login) => void }) {
  const [form, set] = useState({ ...defaults, pass: "" });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onLogin(form);
      }}
    >
      <h2>Connect to SurrealDB</h2>
      {Object.entries({
        url: "WebSocket URL",
        namespace: "Namespace",
        database: "Database",
        login: "Viewer login",
        pass: "Password",
      }).map(([field, title]) => {
        const key = field as keyof Login;
        return (
          <label key={field}>
            {title}
            <input
              required
              type={key === "pass" ? "password" : "text"}
              value={form[key]}
              onChange={(e) => set({ ...form, [key]: e.target.value })}
            />
          </label>
        );
      })}
      <button className="primary">Connect</button>
    </form>
  );
}
const group = (l: Leg) => l.node + "|" + l.call_uuid;
function App() {
  const [login, setLogin] = useState<Login | null>(
    defaults.pass ? defaults : null,
  );
  const { data, status, reader } = useFeed(login);
  const [seed, setSeed] = useState<Leg | null>(null);
  const [page, setPage] = useState(0);
  const [node, setNode] = useState("");
  const [query, search] = useState("");
  const [selected, open] = useState<Leg | null>(null);
  const [menu, toggle] = useState(false);
  const [now, tick] = useState(Date.now);
  const [samples, record] = useState<Sample[]>([]);
  const [state, filter] = useState("");
  const [size, limit] = useState(25);
  const [settings, configure] = useState(false);
  const nodes = data.fs_node;
  const hostname = (id: string) =>
    nodes.find((n) => n.id === id)?.hostname || "Unassigned";
  const online = nodes.filter(
    (n) => now - Date.parse(n.heartbeat_at || "") < 90000,
  );
  const scoped = (l: { node: string }) => !node || l.node === node;
  const live = (l: { node: string }) =>
    scoped(l) && online.some((n) => n.id === l.node);
  const channels = data.fs_channel.filter(live);
  const bridges = data.fs_live_bridge.filter(live);
  const calls = new Set(channels.map(group)).size;
  const active = online.filter((n) => !node || n.id === node).length;
  const history = data.fs_history
    .map((l) => ({
      ...l,
      node: nodes.find((n) => n.core === l.core)?.id || l.core || "",
      state: "CLOSED",
    }))
    .filter(scoped)
    .sort((a, b) => Number(b.ended) - Number(a.ended));
  const list = page === 3 ? history : channels;
  const matches = list.filter(
    (l) =>
      (!state || l.state === state) &&
      [l.caller, l.destination, l.uuid, l.call_uuid, l.cause, hostname(l.node)]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const details =
    selected &&
    (list.find((l) => l.uuid === selected.uuid && l.node === selected.node) ||
      selected);
  const related = details
    ? list.filter((l) => group(l) === group(details))
    : [];
  const pastEdges = data.fs_history_bridge
    .filter((e) => related.some((l) => e.pair.includes(l.uuid)))
    .sort((a, b) => a.at_us - b.at_us);
  function reset() {
    setSeed(null);
    search("");
    filter("");
    open(null);
    limit(25);
    toggle(false);
  }
  function navigate(i: number) {
    reset();
    setPage(i);
  }
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        open(null);
        toggle(false);
        configure(false);
      }
    };
    window.addEventListener("keydown", escape);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", escape);
    };
  }, []);
  useEffect(() => {
    record([]);
  }, [node, login, status]);
  useEffect(() => {
    if (status === "Live")
      record((prev) => [...prev.slice(-899), [now, calls, channels.length]]);
  }, [now, status]);
  if (!login)
    return (
      <div className="auth">
        <div>
          <Brand />
          <Connection onLogin={setLogin} />
        </div>
      </div>
    );
  return (
    <div className="app">
      {menu && <div className="shade" onClick={() => toggle(false)} />}
      <aside className={menu ? "visible" : ""}>
        <Brand />
        <small>Monitoring</small>
        {pages.map((p, i) => {
          const Icon = icons[i];
          return (
            <button
              key={p}
              className={page === i ? "current" : ""}
              onClick={() => navigate(i)}
            >
              <Icon />
              {p}
              {i === 1 && <b>{calls}</b>}
            </button>
          );
        })}
        <small>FreeSWITCH nodes</small>
        <div className="nodes">
          {nodes.map((n) => (
            <button
              key={n.id}
              title={n.id}
              onClick={() => {
                setNode(node === n.id ? "" : n.id);
                reset();
              }}
              className={node === n.id ? "current" : ""}
            >
              <Server />
              {n.hostname || n.id}
              <i className={online.includes(n) ? "" : "off"} />
            </button>
          ))}
        </div>
        <div className="bottom">
          <button onClick={() => configure(true)}>
            <Settings2 />
            Connection
          </button>
          <button
            onClick={() => {
              setLogin(null);
              setNode("");
              reset();
            }}
          >
            <LogOut />
            Sign out
          </button>
        </div>
      </aside>
      <main>
        <div className="bar">
          <button className="mobile" title="Menu" onClick={() => toggle(true)}>
            <Menu />
          </button>
          <span>Monitoring</span>
          <ChevronRight />
          {pages[page]}
          <button
            className={"status " + (status === "Live" ? "" : "warn")}
            onClick={() => configure(true)}
          >
            <i />
            {status}
          </button>
          <time>{time(now)}</time>
        </div>
        <article>
          <header>
            <h1>{pages[page]}</h1>
            <select
              aria-label="FreeSWITCH node"
              value={node}
              onChange={(e) => {
                setNode(e.target.value);
                reset();
              }}
            >
              <option value="">All nodes</option>
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.hostname} · {n.id.slice(-6)}
                </option>
              ))}
            </select>
          </header>
          {status !== "Live" && (
            <button className="notice" onClick={() => configure(true)}>
              {status} · Check connection settings
            </button>
          )}
          {page === 0 && (
            <>
              <div className="metrics">
                {[PhoneCall, Radio, ArrowLeftRight, Server].map((Icon, i) => (
                  <section key={i}>
                    <div className="tile">
                      <Icon />
                    </div>
                    <div>
                      <span>
                        {
                          [
                            "Active calls",
                            "Open channels",
                            "Live bridges",
                            "Nodes online",
                          ][i]
                        }
                      </span>
                      <strong>
                        {status === "Live"
                          ? [calls, channels.length, bridges.length, active][i]
                          : "-"}
                      </strong>
                    </div>
                  </section>
                ))}
              </div>
              <div className="charts">
                <Traffic samples={samples} />
                <States legs={channels} />
              </div>
            </>
          )}
          {page >= 7 ? (
            <Insights
              key={node + page}
              reader={status === "Live" ? (reader ?? undefined) : undefined}
              incident={page === 7}
              nodes={nodes.filter((n) => !node || n.id === node)}
              core={nodes.find((n) => n.id === node)?.core}
              inspect={(l) => {
                navigate(2);
                setSeed(l);
              }}
            />
          ) : page === 6 ? (
            <Topology
              nodes={nodes.filter((n) => !node || n.id === node)}
              online={online}
              legs={channels}
              history={history}
              bridges={bridges}
            />
          ) : page >= 4 ? (
            <Reports
              key={node + page}
              reader={reader}
              nodes={nodes}
              core={nodes.find((n) => n.id === node)?.core}
              quality={page === 4}
              inspect={(l) => {
                navigate(2);
                setSeed(l);
              }}
            />
          ) : page === 2 ? (
            <Explorer
              key={node}
              reader={reader}
              core={nodes.find((n) => n.id === node)?.core}
              seed={seed}
            />
          ) : (
            <section className="table">
              <header>
                <h2>
                  {page === 3 ? "Completed legs" : "Active channels"}{" "}
                  <em>{matches.length}</em>
                </h2>
                {page === 0 ? (
                  <button className="link" onClick={() => navigate(1)}>
                    View all <ArrowUpRight />
                  </button>
                ) : (
                  <div className="filters">
                    <label>
                      <Search />
                      <input
                        placeholder="Search number or UUID"
                        value={query}
                        onChange={(e) => {
                          search(e.target.value);
                          limit(25);
                        }}
                      />
                    </label>
                    {page === 1 && (
                      <select
                        aria-label="Channel state"
                        value={state}
                        onChange={(e) => filter(e.target.value)}
                      >
                        <option value="">All states</option>
                        {Object.keys(colors).map((s) => (
                          <option key={s} value={s}>
                            {label(s)}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
              </header>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Caller",
                        "Destination",
                        "Node",
                        page === 3 ? "Hangup cause" : "State",
                        page === 3 ? "Ended" : "Last event",
                        "",
                      ].map((s) => (
                        <th key={s}>{s}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matches.slice(0, page === 0 ? 6 : size).map((l) => (
                      <tr key={l.id} onClick={() => open(l)}>
                        <td>
                          {l.direction === "outbound" ? (
                            <PhoneOutgoing />
                          ) : (
                            <PhoneIncoming />
                          )}
                          {l.caller || "Unknown"}
                        </td>
                        <td>{l.destination || "Unknown"}</td>
                        <td>{hostname(l.node)}</td>
                        <td>
                          {page === 3 ? (
                            l.cause
                          ) : (
                            <span
                              className="badge"
                              style={{ color: colors[l.state] }}
                            >
                              <i />
                              {label(l.state)}
                            </span>
                          )}
                        </td>
                        <td>
                          {page === 3
                            ? l.ended
                              ? new Date(l.ended * 1000).toLocaleString()
                              : "-"
                            : time(l.clock![0] / 1000)}
                        </td>
                        <td>
                          <button title="Channel details">
                            <ChevronRight />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!matches.length && <p>No matching channels</p>}
              {page > 0 && matches.length > size && (
                <button className="more" onClick={() => limit(size + 25)}>
                  Show more
                </button>
              )}
            </section>
          )}
        </article>
      </main>
      {(settings || details) && (
        <div
          className="shade"
          onClick={() => {
            configure(false);
            open(null);
          }}
        >
          <div
            role="dialog"
            className="drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="close"
              title="Close"
              onClick={() => {
                open(null);
                configure(false);
              }}
            >
              <X />
            </button>
            {settings ? (
              <Connection
                onLogin={(l) => {
                  setLogin(l);
                  configure(false);
                  setNode("");
                  reset();
                }}
              />
            ) : (
              details && (
                <>
                  <h2>Conversation</h2>
                  <h1>
                    {details.caller} → {details.destination}
                  </h1>
                  <dl>
                    {Object.entries({
                      "Channel UUID": details.uuid,
                      "Call UUID": details.call_uuid,
                      Node: hostname(details.node),
                      Direction: details.direction,
                      State: related.some((l) => l.id === details.id)
                        ? details.state
                        : "No longer active",
                      Duration:
                        details.duration != null
                          ? details.duration + " s"
                          : undefined,
                      Cause: details.cause,
                    }).map(
                      ([key, v]) =>
                        v && (
                          <div key={key}>
                            <dt>{key}</dt>
                            <dd>{v}</dd>
                          </div>
                        ),
                    )}
                  </dl>
                  {page === 3 && (
                    <button
                      className="link"
                      onClick={() => {
                        navigate(2);
                        setSeed(details);
                      }}
                    >
                      Open in Graph Explorer <ArrowUpRight />
                    </button>
                  )}
                  <h2>Related legs</h2>
                  <Graph
                    legs={related}
                    edges={
                      page === 3
                        ? pastEdges
                            .filter((e) => e.phase === "start")
                            .map((e) => ({ ...e, node: details.node }))
                        : bridges
                    }
                    open={open}
                  />
                  {page === 3 && (
                    <dl>
                      {related
                        .filter((l) => "transferred" in l && l.transferred)
                        .map((l) => (
                          <div key={l.id}>
                            <dt>Transfer recorded</dt>
                            <dd>
                              {l.caller} → {l.destination}
                            </dd>
                          </div>
                        ))}
                      {pastEdges.map((e) => (
                        <div key={e.id}>
                          <dt>
                            {time(e.at_us / 1000)} · Bridge {e.phase}
                          </dt>
                          <dd>
                            {e.pair
                              .map(
                                (u) =>
                                  related.find((l) => l.uuid === u)
                                    ?.destination || u.slice(0, 8),
                              )
                              .join(" ↔ ")}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {related.map((l) => (
                    <button className="leg" key={l.id} onClick={() => open(l)}>
                      <Activity />
                      {l.caller} → {l.destination}
                      <ChevronRight />
                    </button>
                  ))}
                </>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
function Brand() {
  return (
    <div className="brand">
      <AudioLines />
      SurrealSwitch
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
