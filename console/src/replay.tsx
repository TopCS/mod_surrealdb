import { useEffect, useState } from "react";
import { Play, Pause, SkipBack, SkipForward, RotateCcw } from "lucide-react";

function elapsed(n: number) {
  const whole = Math.floor(n);
  return [Math.floor(whole / 60), whole % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
export function Replay({
  times,
  at,
  seek,
}: {
  times: number[];
  at: number | null;
  seek: (n: number | null) => void;
}) {
  const [playing, play] = useState(false);
  const [speed, rate] = useState(1);
  const start = times[0],
    end = times[times.length - 1];
  useEffect(() => {
    if (!playing || at === null) return;
    if (at >= end) {
      play(false);
      return;
    }
    const before = performance.now();
    const timer = setTimeout(
      () =>
        seek(Math.min(end, at + ((performance.now() - before) * speed) / 1000)),
      80,
    );
    return () => clearTimeout(timer);
  }, [playing, at, end, speed, seek]);
  if (!(end > start)) return null;
  const cursor = at ?? start;
  function jump(n: number | null) {
    play(false);
    seek(n);
  }
  return (
    <div className="replay">
      <div>
        <h2>Conversation Replay</h2>
        <small>
          {at === null
            ? "Full graph"
            : elapsed(cursor - start) + " / " + elapsed(end - start)}
        </small>
      </div>
      <input
        aria-label="Replay position"
        type="range"
        min={start}
        max={end}
        step="any"
        value={cursor}
        onChange={(e) => jump(+e.target.value)}
      />
      <div>
        <button
          title="Previous event"
          onClick={() =>
            jump([...times].reverse().find((t) => t < cursor) ?? start)
          }
        >
          <SkipBack />
        </button>
        <button
          className="transport"
          title={playing ? "Pause" : "Play replay"}
          onClick={() => {
            if (at === null || at >= end) seek(start);
            play(!playing);
          }}
        >
          {playing ? <Pause /> : <Play />}
        </button>
        <button
          title="Next event"
          onClick={() => jump(times.find((t) => t > cursor) ?? end)}
        >
          <SkipForward />
        </button>
        <select
          aria-label="Replay speed"
          value={speed}
          onChange={(e) => rate(+e.target.value)}
        >
          {[1, 2, 5, 10].map((v) => (
            <option key={v} value={v}>
              {v}x
            </option>
          ))}
        </select>
        <button title="Full graph" onClick={() => jump(null)}>
          <RotateCcw />
        </button>
      </div>
    </div>
  );
}
