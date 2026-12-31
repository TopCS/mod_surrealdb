import { Download, TriangleAlert } from "lucide-react";
import type { Leg } from "./feed";
import { diagnose, report, type Conversation } from "./timeline";

function download(data: Conversation) {
  const file = new Blob([JSON.stringify(report(data), null, 2)], {
    type: "application/json",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "investigation-" + data.legs[0].call_uuid + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function Investigation({
  data,
  selected,
  select,
}: {
  data: Conversation;
  selected?: Leg;
  select: (leg: Leg) => void;
}) {
  const rows = data.legs.map((leg) => ({ leg, ...diagnose(leg) }));
  const spans = data.legs.flatMap((l) =>
    l.started && l.ended && l.ended >= l.started ? [l.started, l.ended] : [],
  );
  const start = Math.min(...spans);
  const span = Math.max(...spans) - start;
  const pct = (seconds: number) => (100 * seconds) / (span || 1) + "%";
  return (
    <section className="investigation">
      <header>
        <h2>Call Investigation</h2>
        <small>
          {rows.length} legs{spans.length > 0 && " · " + span + "s elapsed"}
        </small>
        <button
          onClick={() => download(data)}
          title="Download diagnostic report (JSON)"
        >
          <Download size={16} /> Export report
        </button>
      </header>
      <div className="phase-key">
        <span>Before answer</span>
        <span>Connected</span>
        <span>Transfer</span>
      </div>
      {rows.map(({ leg, findings, setupSeconds, connectedSeconds }, i) => {
        const { started, ended, answer } = leg;
        return (
          <button
            className="leg-track"
            key={leg.uuid}
            aria-pressed={selected?.uuid === leg.uuid}
            onClick={() => select(leg)}
          >
            <strong>
              #{i + 1} {leg.caller || "?"} → {leg.destination || "?"}
            </strong>
            <span className="track">
              {started && ended && ended >= started ? (
                <>
                  <i
                    style={{
                      left: pct(started - start),
                      width: pct(ended - started),
                      background: answer == null ? "#89969e" : undefined,
                    }}
                  />
                  {answer &&
                  setupSeconds != null &&
                  connectedSeconds != null ? (
                    <i
                      className="connected"
                      style={{
                        left: pct(answer - start),
                        width: pct(connectedSeconds),
                      }}
                    />
                  ) : null}
                  {leg.transfers?.map(
                    ({ epoch }, j) =>
                      Number(epoch) >= started &&
                      Number(epoch) <= ended && (
                        <b
                          key={j}
                          title={new Date(
                            Number(epoch) * 1000,
                          ).toLocaleString()}
                          style={{ left: pct(Number(epoch) - start) }}
                        />
                      ),
                  )}
                </>
              ) : (
                "Timing unavailable"
              )}
            </span>
            <span>
              {setupSeconds != null
                ? setupSeconds + "s to answer"
                : answer === 0
                  ? "Unanswered"
                  : "Answer unknown"}
              {connectedSeconds != null &&
                " · " + connectedSeconds + "s connected"}
            </span>
            {findings.length > 0 && (
              <span className="finding">
                <TriangleAlert size={14} />
                {findings.join(" · ")}
              </span>
            )}
          </button>
        );
      })}
    </section>
  );
}
