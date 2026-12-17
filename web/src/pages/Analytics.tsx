import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, fmtDate, fmtNum, pct } from "../api";
import { useSession } from "../session";
import { ActionButton, Banner, Empty, Loading, Stat, toast, useAsync } from "../components/ui";
import { ChartTip, SERIES, axisProps } from "../components/chart";
import type { OverviewData } from "./Overview";

interface MediaRowPerf { ig_media_id: string; captured_at: string; metrics: Record<string, any>; unavailable: Record<string, string>; media_meta: any; code: string | null; title: string | null; format: string | null; pillar: string | null; engagementRate: number | null }

const fmtOf = (r: MediaRowPerf) => r.format ?? (r.media_meta?.media_product_type === "REELS" ? "REEL" : r.media_meta?.media_type === "CAROUSEL_ALBUM" ? "CAROUSEL" : r.media_meta?.media_product_type === "STORY" ? "STORY" : "IMAGE");

export function Analytics() {
  const { me } = useSession();
  const ov = useAsync(() => api.get<OverviewData>("/analytics/overview"));
  const media = useAsync(() => api.get<{ media: MediaRowPerf[] }>("/analytics/media"));
  const reports = useAsync(() => api.get<{ reports: any[] }>("/reports"));
  const [view, setView] = useState<"chart" | "table">("chart");
  const rows = (media.data?.media ?? []).slice().sort((a, b) => String(b.media_meta?.timestamp).localeCompare(String(a.media_meta?.timestamp)));
  const reachData = rows.slice(0, 15).reverse().map((r) => ({ name: r.code ?? new Date(r.media_meta?.timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" }), reach: r.metrics.reach != null ? Number(r.metrics.reach) : null, title: r.title ?? r.media_meta?.caption?.slice(0, 40) }));
  const byFormat = Object.entries(rows.reduce<Record<string, number[]>>((acc, r) => { if (r.engagementRate != null) (acc[fmtOf(r)] ??= []).push(r.engagementRate); return acc; }, {}))
    .map(([format, xs]) => ({ format, rate: xs.reduce((a, b) => a + b, 0) / xs.length, posts: xs.length }));
  const m = ov.data?.account?.metrics ?? {};
  const un = ov.data?.account?.unavailable ?? {};
  const latest = reports.data?.reports[0];
  return (
    <>
      <div className="page-head">
        <div><h1>Analytics</h1><p>All figures come from Meta's Instagram insights. Metrics Meta doesn't return are shown as unavailable, never zero.</p></div>
        <div className="row">
          <span className="small faint">Synced {fmtDate(ov.data?.lastSyncedAt)}</span>
          {me.role !== "viewer" && <ActionButton className="btn primary" onRun={async () => { const r = await api.post<any>("/analytics/sync"); toast("ok", `Synced @${r.account?.username}: ${r.mediaSnapshots} posts.`); ov.reload(); media.reload(); }}>Sync from Meta</ActionButton>}
        </div>
      </div>
      {ov.error && <Banner kind="error">{ov.error}</Banner>}
      {!ov.data?.account && !ov.loading && <Banner kind="info">No insights stored yet. Connect the account and run a sync.</Banner>}
      {ov.data?.account && (
        <div className="grid g6" style={{ marginBottom: 16 }}>
          {[["followers_count", "Followers"], ["reach_7d", "Reach 7d"], ["views_7d", "Views 7d"], ["accounts_engaged_7d", "Engaged 7d"], ["saves_7d", "Saves 7d"], ["website_clicks_7d", "Link clicks 7d"]].map(([k, l]) => (
            <Stat key={k} label={l} value={m[k] !== undefined ? fmtNum(m[k]) : "n/a"} sub={m[k] === undefined ? (un[k] ? `Meta: ${String(un[k]).slice(0, 60)}` : "not returned") : undefined} />
          ))}
        </div>
      )}
      <div className="row" style={{ marginBottom: 10 }}><div className="spacer" /><div className="tabs"><button className={view === "chart" ? "on" : ""} onClick={() => setView("chart")}>Charts</button><button className={view === "table" ? "on" : ""} onClick={() => setView("table")}>Table</button></div></div>
      {media.error && <Banner kind="error">{media.error}</Banner>}
      {media.loading && !media.data ? <div className="card"><Loading rows={5} /></div> : rows.length === 0 ? <Empty title="No post insights yet">Publish approved posts and sync. Post insights become available from Meta shortly after publishing.</Empty> : view === "chart" ? (
        <div className="grid g2">
          <div className="card">
            <div className="card-head"><h2>Reach per post</h2><span className="small faint">last {reachData.length} posts</span></div>
            <div style={{ height: 260 }}>
              <ResponsiveContainer>
                <BarChart data={reachData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="20%">
                  <CartesianGrid vertical={false} stroke="#1d3046" />
                  <XAxis dataKey="name" {...axisProps} />
                  <YAxis {...axisProps} width={48} />
                  <Tooltip content={<ChartTip />} cursor={{ fill: "rgba(51,140,237,0.08)" }} />
                  <Bar dataKey="reach" name="Reach" fill={SERIES} radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="card">
            <div className="card-head"><h2>Engagement rate by format</h2><span className="small faint">avg of interactions ÷ reach</span></div>
            {byFormat.length === 0 ? <Empty title="Not enough data" /> : (
              <div style={{ height: 260 }}>
                <ResponsiveContainer>
                  <BarChart data={byFormat} layout="vertical" margin={{ top: 8, right: 16, left: 8, bottom: 0 }}>
                    <CartesianGrid horizontal={false} stroke="#1d3046" />
                    <XAxis type="number" {...axisProps} tickFormatter={(v) => `${(v * 100).toFixed(0)}%`} />
                    <YAxis type="category" dataKey="format" {...axisProps} width={80} />
                    <Tooltip content={<ChartTip format={(v: number) => pct(v)} />} cursor={{ fill: "rgba(51,140,237,0.08)" }} />
                    <Bar dataKey="rate" name="Avg engagement rate" fill={SERIES} radius={[0, 4, 4, 0]} maxBarSize={26} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            <div className="small faint">{byFormat.map((f) => `${f.format}: ${f.posts} post${f.posts > 1 ? "s" : ""}`).join(" · ")}</div>
          </div>
        </div>
      ) : (
        <div className="card" style={{ overflow: "auto" }}>
          <table className="tbl">
            <thead><tr><th>Post</th><th>Format</th><th>Posted</th><th className="num">Reach</th><th className="num">Views</th><th className="num">Likes</th><th className="num">Comments</th><th className="num">Saves</th><th className="num">Shares</th><th className="num">Eng. rate</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.ig_media_id}>
                <td><a href={r.media_meta?.permalink} target="_blank" rel="noreferrer">{r.title ?? (r.media_meta?.caption?.slice(0, 50) || r.ig_media_id)}</a>{r.code && <div className="small faint mono">{r.code}</div>}</td>
                <td>{fmtOf(r)}</td><td className="small">{fmtDate(r.media_meta?.timestamp)}</td>
                {["reach", "views", "likes", "comments", "saved", "shares"].map((k) => <td key={k} className="num" title={r.unavailable?.[k] ?? ""}>{r.metrics[k] !== undefined ? fmtNum(r.metrics[k]) : <span className="faint">n/a</span>}</td>)}
                <td className="num">{pct(r.engagementRate)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Reports</h2>
          {me.role !== "viewer" && <div className="row">
            <ActionButton className="btn sm" onRun={async () => { await api.post("/reports", { period: "week" }); reports.reload(); }}>Build weekly report</ActionButton>
            <ActionButton className="btn sm" onRun={async () => { await api.post("/reports", { period: "month" }); reports.reload(); }}>Build monthly report</ActionButton>
          </div>}
        </div>
        {!latest ? <div className="small faint">No reports yet.</div> : (
          <div className="stack">
            <div className="small faint">Latest: {latest.period_type} {latest.period_start?.slice(0, 10)} → {latest.period_end?.slice(0, 10)} · follower change {latest.body.account?.followerChange ?? "n/a"}</div>
            {latest.body.dataNotes?.map((d: string) => <Banner key={d} kind="info">{d}</Banner>)}
            {latest.body.recommendations?.length > 0 && <div><b>Recommendations</b><ul>{latest.body.recommendations.map((r: string) => <li key={r}>{r}</li>)}</ul></div>}
            {latest.body.best?.length > 0 && <div><b>Best performing</b><ul>{latest.body.best.map((b: any) => <li key={b.igMediaId}>{b.title ?? b.caption} — {pct(b.engagementRate)}</li>)}</ul></div>}
            {latest.body.weak?.length > 0 && <div><b>Weakest</b><ul>{latest.body.weak.map((b: any) => <li key={b.igMediaId}>{b.title ?? b.caption} — {pct(b.engagementRate)}</li>)}</ul></div>}
          </div>
        )}
      </div>
    </>
  );
}
