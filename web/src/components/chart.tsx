import { fmtNum } from "../api";

/** Single-series slot (validated dark-mode slot 1). Tables accompany charts as the accessible view. */
export const SERIES = "#338ced";
export const axisProps = { stroke: "#6d8399", tick: { fill: "#9fb3c8", fontSize: 11 }, tickLine: false, axisLine: false } as const;

export function ChartTip({ active, payload, label, format }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="tooltip-box">
      <div className="faint" style={{ marginBottom: 2 }}>{label}</div>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="row" style={{ gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, background: p.color ?? SERIES, display: "inline-block" }} />
          <span>{p.name}</span><b style={{ marginLeft: "auto" }}>{format ? format(p.value) : fmtNum(p.value)}</b>
        </div>
      ))}
    </div>
  );
}
