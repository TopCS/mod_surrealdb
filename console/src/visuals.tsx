import { useEffect, useRef, useState } from "react";
import cytoscape from "cytoscape";
import * as echarts from "echarts/core";
import { LineChart, PieChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { Maximize, Plus, Minus } from "lucide-react";
import type { Leg, Bridge } from "./feed";
echarts.use([
  LineChart,
  PieChart,
  GridComponent,
  TooltipComponent,
  CanvasRenderer,
]);
export const colors: Record<string, string> = {
  ANSWERED: "#0ca781",
  RINGING: "#e7a236",
  HELD: "#9467d4",
  CREATED: "#4284db",
};
export const label = (s: string) => s[0] + s.slice(1).toLowerCase();
export type Sample = [number, number, number];
function Chart({ option }: { option: echarts.EChartsCoreOption }) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.EChartsType | null>(null);
  useEffect(() => {
    const instance = echarts.init(ref.current!);
    chart.current = instance;
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(ref.current!);
    return () => {
      observer.disconnect();
      instance.dispose();
    };
  }, []);
  useEffect(() => {
    chart.current?.setOption(option, true);
  }, [option]);
  return <div ref={ref} className="chart" />;
}
export function Traffic({ samples }: { samples: Sample[] }) {
  const [range, set] = useState(60);
  const latest = samples.at(-1)?.[0] ?? Date.now();
  return (
    <section>
      <header>
        <h2>Call traffic</h2>
        <select
          aria-label="Traffic window"
          value={range}
          onChange={(e) => set(+e.target.value)}
        >
          <option value={60}>Last minute</option>
          <option value={300}>Last 5 min</option>
          <option value={900}>Last 15 min</option>
        </select>
      </header>
      <div className="legend">
        <span>
          <i />
          Calls
        </span>
        <span>
          <i style={{ background: "#5185de" }} />
          Channels
        </span>
      </div>
      <Chart
        option={{
          animation: false,
          grid: { left: 32, right: 24, top: 15, bottom: 32 },
          tooltip: { trigger: "axis" },
          xAxis: {
            type: "time",
            min: latest - range * 1000,
            max: latest,
            splitNumber: 5,
            axisLabel: {
              color: "#77818a",
              hideOverlap: true,
              formatter: (n: number) => new Date(n).toTimeString().slice(0, 8),
            },
            axisLine: { show: false },
            axisTick: { show: false },
          },
          yAxis: {
            type: "value",
            minInterval: 1,
            axisLabel: { color: "#77818a" },
            splitLine: { lineStyle: { color: "#e9eef0", type: "dashed" } },
          },
          series: ["Calls", "Channels"].map((name, i) => ({
            name,
            type: "line",
            symbol: "none",
            step: "end",
            color: i ? "#5185de" : "#0ca781",
            areaStyle: { opacity: i ? 0.06 : 0.12 },
            data: samples.map((s) => [s[0], s[i + 1]]),
          })),
        }}
      />
    </section>
  );
}
export function States({ legs }: { legs: Leg[] }) {
  const data = Object.entries(colors).map(([state, color]) => ({
    name: label(state),
    value: legs.filter((l) => l.state === state).length,
    itemStyle: { color },
  }));
  return (
    <section>
      <header>
        <h2>Channel states</h2>
      </header>
      <div className="states">
        <div className="ring">
          <Chart
            option={{
              animation: false,
              series: [
                {
                  type: "pie",
                  radius: ["70%", "91%"],
                  stillShowZeroSum: false,
                  label: { show: false },
                  padAngle: 2,
                  data: legs.length
                    ? data
                    : [{ value: 1, itemStyle: { color: "#edf0f2" } }],
                },
              ],
            }}
          />
          <strong>
            {legs.length}
            <small>Channels</small>
          </strong>
        </div>
        <div>
          {data.map((d) => (
            <div className="state" key={d.name}>
              <i style={{ background: d.itemStyle.color }} />
              {d.name}
              <b>{d.value}</b>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
export function Graph({
  legs,
  edges,
  open,
}: {
  legs: Leg[];
  edges: Bridge[];
  open: (l: Leg) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const graph = useRef<cytoscape.Core | null>(null);
  const fit = () => graph.current?.fit(undefined, 45);
  useEffect(() => {
    const cy = cytoscape({
      container: ref.current!,
      minZoom: 0.12,
      maxZoom: 2,
      style: [
        {
          selector: "node",
          style: {
            label: "data(title)",
            "font-size": 12,
            "font-weight": 600,
            "text-wrap": "wrap",
            "text-valign": "center",
            "background-color": "data(color)",
            color: "#fff",
            width: 104,
            height: 50,
            shape: "roundrectangle",
          },
        },
        {
          selector: "edge",
          style: {
            width: 2,
            "line-color": "#92a2a9",
            "curve-style": "bezier",
            label: "data(title)",
            "font-size": 11,
            "text-background-color": "#fff",
            "text-background-opacity": 1,
            "text-background-padding": "4px",
            color: "#56616c",
          },
        },
        { selector: ".bridge", style: { "line-color": "#0ca781", width: 3 } },
        {
          selector: ".parent",
          style: { "line-style": "dashed", "target-arrow-shape": "triangle" },
        },
      ],
    });
    graph.current = cy;
    cy.on("tap", "node", (e) => open(e.target.data("leg")));
    const observer = new ResizeObserver(() => {
      cy.resize();
      fit();
    });
    observer.observe(ref.current!);
    return () => {
      observer.disconnect();
      cy.destroy();
    };
  }, []);
  useEffect(() => {
    const cy = graph.current!;
    const items: cytoscape.ElementDefinition[] = [];
    const ids = new Map(legs.map((l) => [l.node + l.uuid, l.id]));
    const groups = new Map<string, number>();
    const slots = new Map<string, number>();
    for (const leg of legs) {
      const key = leg.node + leg.call_uuid;
      if (!groups.has(key)) groups.set(key, groups.size);
      const row = groups.get(key)!;
      const col = slots.get(key) ?? 0;
      slots.set(key, col + 1);
      items.push({
        data: {
          id: leg.id,
          leg,
          title:
            (leg.destination || leg.uuid.slice(0, 8)) +
            "\n" +
            label(leg.state || "CLOSED"),
          color: colors[leg.state] || "#506173",
        },
        position: { x: col * 220, y: row * 105 },
      });
      const source = ids.get(leg.node + leg.origin);
      if (source && source !== leg.id)
        items.push({
          classes: "parent",
          data: {
            id: "p" + leg.id,
            source,
            target: leg.id,
            title: "Originated",
          },
        });
    }
    for (const e of edges) {
      const [source, target] = e.pair.map((u) => ids.get(e.node + u));
      if (source && target)
        items.push({
          classes: "bridge",
          data: { id: e.id, source, target, title: "Bridge" },
        });
    }
    const changed =
      cy.nodes().length !== legs.length ||
      legs.some((l) => !cy.getElementById(l.id).length);
    cy.batch(() => {
      const keep = new Set(items.map((i) => i.data.id));
      cy.elements()
        .filter((el) => !keep.has(el.id()))
        .remove();
      for (const item of items.sort(
        (a, b) => Number(!!a.data.source) - Number(!!b.data.source),
      )) {
        const el = cy.getElementById(item.data.id!);
        if (el.length) {
          el.data(item.data);
          if (changed && item.position) el.position(item.position);
        } else cy.add(item);
      }
    });
    if (changed && items.length) fit();
  }, [legs, edges]);
  function zoom(mult: number) {
    const cy = graph.current!;
    cy.zoom({
      level: cy.zoom() * mult,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  }
  return (
    <div className="graph">
      <div ref={ref} className="canvas" />
      {!legs.length && <p>No channels in this view</p>}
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
      </div>
    </div>
  );
}
