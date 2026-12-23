import { useId } from "react";

export function FleetMark() {
  return <img src="/fleetflow-logo.svg" className="fleet-mark" alt="FleetFlow" width="154" height="32" />;
}

export function RouteGraphic({
  stops = ["TP. Hồ Chí Minh", "Đồng Nai", "Bình Thuận", "Nha Trang"],
  revised = false,
  current = 1,
}: {
  stops?: string[];
  revised?: boolean;
  current?: number;
}) {
  const id = useId();
  const points = stops.map((_, i) => ({
    x: 52 + i * (596 / Math.max(1, stops.length - 1)),
    y: i % 2 === 0 ? 94 : 60,
  }));
  return (
    <div className="route-graphic">
      <svg viewBox="0 0 700 168" role="img" aria-labelledby={id}>
        <title id={id}>
          {revised
            ? "Sơ đồ tuyến mới được đề nghị"
            : "Sơ đồ thứ tự điểm dừng trên tuyến"}
          : {stops.join(", ")}
        </title>
        <path
          d={points.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(" ")}
          stroke="var(--control)"
          strokeWidth="2"
          fill="none"
        />
        <path
          d={points
            .slice(0, Math.min(current + 1, points.length))
            .map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`)
            .join(" ")}
          stroke="var(--accent)"
          strokeWidth="3"
          fill="none"
        />
        {points.map((p, i) => (
          <g key={`${stops[i]}-${i}`}>
            <circle
              cx={p.x}
              cy={p.y}
              r={i === current ? 8 : 5}
              fill={i <= current ? "var(--accent)" : "var(--surface)"}
              stroke={i <= current ? "var(--accent)" : "var(--control)"}
              strokeWidth="2"
            />
            <text
              x={p.x}
              y={p.y + 30}
              textAnchor="middle"
              className="route-stop-label"
            >
              {stops[i].replace("TP. Hồ Chí Minh", "TP. HCM")}
            </text>
            <text
              x={p.x}
              y={p.y - 20}
              textAnchor="middle"
              className="route-stop-number"
            >
              {String(i + 1).padStart(2, "0")}
            </text>
          </g>
        ))}
      </svg>
      <ol
        className="route-compact"
        aria-label={revised ? "Tuyến đề nghị" : "Thứ tự điểm trên tuyến"}
      >
        {stops.map((stop, i) => (
          <li key={`${stop}-${i}`} className={i <= current ? "is-passed" : ""}>
            <span>{String(i + 1).padStart(2, "0")}</span>
            <strong>{stop}</strong>
            {i === current && <small>Điểm tham chiếu</small>}
          </li>
        ))}
      </ol>
    </div>
  );
}
