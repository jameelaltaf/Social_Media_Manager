import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, fmtDate, fmtNum, pct, type Content } from "../api";
import { useSession } from "../session";
import { Banner, Empty, Loading, Stat, Status, useAsync } from "../components/ui";
import { Thumb } from "../components/Preview";
import { ChartTip, axisProps, SERIES } from "../components/chart";

export interface OverviewData {
  connected: boolean; lastSyncedAt: string | null;
  account: { metrics: Record<string, any>; unavailable: Record<string, string> } | null;
  engagementRate: number | null; engagementRateDefinition: string;
  followerSeries: { captured_at: string; followers: number | null }[];
  counts: Record<string, number>;
}

export function Overview({ go }: { go: (h: string) => void }) {
  const { status } = useSession();
  const ov = useAsync(() => api.get<OverviewData>("/analytics/overview"));
  const upcoming = useAsync(() => api.get<{ items: Content[] }>(`/content?from=${new Date().toISOString()}`));
  const m = ov.data?.account?.metrics ?? {};
  const un = ov.data?.account?.unavailable ?? {};
  const metric = (k: string) => (m[k] !== undefined ? fmtNum(m[k]) : un[k] ? "n/a" : "—");
  const series = (ov.data?.followerSeries ?? []).filter((p) => p.followers != null).map((p) => ({ t: new Date(p.captured_at).toLocaleDateString(undefined, { month: "short", day: "numeric" }), followers: p.followers }));
  return (
    <>
      <div className="page-head">
        <div><h1>Overview</h1><p>@{status?.instagram.account?.username ?? status?.instagram.expectedUsername} · Dental & Aesthetics Growth</p></div>
        <div className="small faint">Last insights sync: {fmtDate(ov.data?.lastSyncedAt)}</div>
      </div>
      {status && !status.instagram.configured && <Banner kind="warn">Instagram is not connected. Add META_ACCESS_TOKEN as a secret on the server — no metrics are shown until Meta returns real data.</Banner>}
      {status?.brandProvisional && <div style={{ marginTop: 10 }}><Banner kind="info">Brand styling is provisional until the original Firas Digital logo and brand files are added (Settings → Brand).</Banner></div>}
      {ov.error && <Banner kind="error">{ov.error}</Banner>}
      {ov.loading && !ov.data ? <div className="card" style={{ marginTop: 16 }}><Loading rows={4} /></div> : ov.data && (
        <>
          <div className="grid g4" style={{ marginTop: 16 }}>
            <Stat label="Followers" value={metric("followers_count")} sub="from Meta profile" />
            <Stat label="Reach · 7d" value={metric("reach_7d")} sub="accounts reached" />
            <Stat label="Engagement rate · 7d" value={pct(ov.data.engagementRate)} sub={ov.data.engagementRateDefinition} />
            <Stat label="Profile views · 7d" value={metric("profile_views_7d")} sub={un.profile_views_7d ? `Meta: ${un.profile_views_7d}` : "Meta account insights"} />
          </div>
          <div className="grid g4" style={{ marginTop: 16 }}>
            <Stat label="Awaiting approval" value={ov.data.counts.pending} sub={<a href="#/approvals">Open Approval Center →</a>} />
            <Stat label="Scheduled" value={ov.data.counts.scheduled} sub="approved, waiting for their time" />
            <Stat label="Published · 7d" value={ov.data.counts.published_7d} sub={`${ov.data.counts.published_total} total, Meta-confirmed`} />
            <Stat label="Failed publishes" value={ov.data.counts.failed} sub={ov.data.counts.failed ? "needs attention" : "none"} />
          </div>
          <div className="grid g2" style={{ marginTop: 16, gridTemplateColumns: "minmax(0,1.4fr) minmax(0,1fr)" }}>
            <div className="card">
              <div className="card-head"><h2>Follower trend</h2><span className="small faint">daily snapshots from Meta</span></div>
              {series.length < 2 ? <Empty title="Not enough data yet">The trend appears after at least two daily insight syncs. Nothing is estimated.</Empty> : (
                <div style={{ height: 240 }}>
                  <ResponsiveContainer>
                    <AreaChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                      <defs><linearGradient id="fg" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={SERIES} stopOpacity={0.35} /><stop offset="100%" stopColor={SERIES} stopOpacity={0} /></linearGradient></defs>
                      <CartesianGrid vertical={false} stroke="#1d3046" />
                      <XAxis dataKey="t" {...axisProps} />
                      <YAxis {...axisProps} width={48} domain={["auto", "auto"]} />
                      <Tooltip content={<ChartTip />} cursor={{ stroke: "#2a4462" }} />
                      <Area type="monotone" dataKey="followers" name="Followers" stroke={SERIES} strokeWidth={2} fill="url(#fg)" activeDot={{ r: 4, stroke: "#0f1b29", strokeWidth: 2 }} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
            <div className="card">
              <div className="card-head"><h2>Coming up</h2><a href="#/calendar" className="small">Calendar →</a></div>
              {upcoming.loading && !upcoming.data ? <Loading /> : (upcoming.data?.items.length ?? 0) === 0 ? <Empty title="Nothing planned">Run the Content Strategist to build next week's calendar.</Empty> : (
                <div className="stack">
                  {upcoming.data!.items.slice(0, 6).map((c) => (
                    <div key={c.id} className="list-item" onClick={() => go(`#/approvals/${c.id}`)}>
                      <Thumb item={c} />
                      <div className="stack" style={{ gap: 4, minWidth: 0 }}>
                        <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.title}</b>
                        <div className="small faint">{c.format} · {fmtDate(c.suggested_publish_at)}</div>
                        <div className="row" style={{ gap: 6 }}><Status value={c.approval_status} /><Status value={c.publish_status} /></div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
