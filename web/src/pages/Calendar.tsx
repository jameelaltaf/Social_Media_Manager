import { useMemo, useState } from "react";
import { api, describeError, type Content } from "../api";
import { useSession } from "../session";
import { Banner, Loading, Status, toast, useAsync } from "../components/ui";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const mondayOf = (d: Date) => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const key = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export function Calendar({ go }: { go: (h: string) => void }) {
  const { me } = useSession();
  const [mode, setMode] = useState<"month" | "week">("month");
  const [anchor, setAnchor] = useState(() => new Date());
  const [drop, setDrop] = useState<string | null>(null);
  const range = useMemo(() => {
    if (mode === "week") { const s = mondayOf(anchor); return { start: s, days: 7 }; }
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const s = mondayOf(first);
    const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
    const days = Math.ceil((addDays(mondayOf(last), 7).getTime() - s.getTime()) / 86400000);
    return { start: s, days };
  }, [mode, anchor]);
  const end = addDays(range.start, range.days);
  const q = useAsync(() => api.get<{ items: Content[] }>(`/content?from=${range.start.toISOString()}&to=${end.toISOString()}`), [range.start.getTime(), range.days]);
  const byDay = useMemo(() => {
    const m = new Map<string, Content[]>();
    for (const c of q.data?.items ?? []) {
      if (!c.suggested_publish_at) continue;
      const k = key(new Date(c.suggested_publish_at));
      m.set(k, [...(m.get(k) ?? []), c].sort((a, b) => a.suggested_publish_at!.localeCompare(b.suggested_publish_at!)));
    }
    return m;
  }, [q.data]);
  const editable = me.role !== "viewer";
  const move = async (id: string, day: Date) => {
    const c = q.data?.items.find((x) => x.id === id);
    if (!c?.suggested_publish_at) return;
    const old = new Date(c.suggested_publish_at);
    if (key(old) === key(day)) return;
    if (c.publish_status === "PUBLISHED" || c.publish_status === "PUBLISHING") return toast("warn", "Published content can't be moved.");
    if (c.approval_status === "APPROVED" && !window.confirm(`"${c.title}" is approved. Moving it cancels the approval and it must be approved again for the new date. Continue?`)) return;
    const next = new Date(day.getFullYear(), day.getMonth(), day.getDate(), old.getHours(), old.getMinutes());
    try {
      await api.patch(`/content/${id}`, { suggestedPublishAt: next.toISOString() });
      toast("ok", `Moved to ${next.toLocaleString()}${c.approval_status === "APPROVED" ? " — re-approval required" : ""}`);
      q.reload();
    } catch (e) { toast("error", describeError(e)); }
  };
  const today = key(new Date());
  const title = mode === "month" ? anchor.toLocaleDateString(undefined, { month: "long", year: "numeric" })
    : `${range.start.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${addDays(range.start, 6).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
  const days = Array.from({ length: range.days }, (_, i) => addDays(range.start, i));
  const shift = (n: number) => setAnchor(mode === "month" ? new Date(anchor.getFullYear(), anchor.getMonth() + n, 1) : addDays(anchor, 7 * n));
  return (
    <>
      <div className="page-head">
        <div><h1>Content Calendar</h1><p>Drag a post to another day to reschedule it. Times are shown in your local timezone.</p></div>
        <div className="row">
          <button className="btn sm" onClick={() => shift(-1)}>‹</button>
          <b style={{ minWidth: 180, textAlign: "center" }}>{title}</b>
          <button className="btn sm" onClick={() => shift(1)}>›</button>
          <button className="btn sm ghost" onClick={() => setAnchor(new Date())}>Today</button>
          <div className="tabs"><button className={mode === "month" ? "on" : ""} onClick={() => setMode("month")}>Month</button><button className={mode === "week" ? "on" : ""} onClick={() => setMode("week")}>Week</button></div>
        </div>
      </div>
      <div className="row small faint" style={{ marginBottom: 10 }}>
        {[["REEL", "#e24d8b"], ["CAROUSEL", "#338ced"], ["IMAGE", "#d28e05"], ["STORY", "#9887ef"]].map(([f, c]) => <span key={f} className="row" style={{ gap: 6 }}><span style={{ width: 10, height: 10, borderRadius: 3, background: c }} />{f.toLowerCase()}</span>)}
      </div>
      {q.error && <Banner kind="error">{q.error}</Banner>}
      {q.loading && !q.data ? <div className="card"><Loading rows={6} /></div> : (
        <div className="card" style={{ padding: 12 }}>
          <div className="cal">{DOW.map((d) => <div key={d} className="cal-dow">{d}</div>)}</div>
          <div className={mode === "week" ? "week" : "cal"}>
            {days.map((d) => {
              const k = key(d);
              const items = byDay.get(k) ?? [];
              return (
                <div key={k} className={`cal-day ${mode === "month" && d.getMonth() !== anchor.getMonth() ? "other" : ""} ${k === today ? "today" : ""} ${drop === k ? "drop" : ""}`}
                  onDragOver={(e) => { if (editable) { e.preventDefault(); setDrop(k); } }}
                  onDragLeave={() => setDrop((x) => (x === k ? null : x))}
                  onDrop={(e) => { e.preventDefault(); setDrop(null); move(e.dataTransfer.getData("text/plain"), d); }}>
                  <div className="dnum">{d.getDate()}</div>
                  {items.map((c) => {
                    const locked = c.publish_status === "PUBLISHED" || c.publish_status === "PUBLISHING";
                    return (
                      <div key={c.id} className={`cal-ev ${locked ? "locked" : ""}`} data-fmt={c.format} draggable={editable && !locked}
                        onDragStart={(e) => e.dataTransfer.setData("text/plain", c.id)} onClick={() => go(`#/approvals/${c.id}`)}
                        title={`${c.title}\n${c.approval_status} / ${c.publish_status}`}>
                        <span className="faint">{new Date(c.suggested_publish_at!).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span> {c.title}
                        {mode === "week" && <div style={{ marginTop: 4 }}><Status value={c.publish_status !== "NOT_SCHEDULED" ? c.publish_status : c.approval_status} /></div>}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
