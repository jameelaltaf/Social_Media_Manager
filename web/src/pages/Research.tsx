import { useState } from "react";
import { api, canEdit, fmtDate } from "../api";
import { useSession } from "../session";
import { ActionButton, Banner, Empty, Loading, toast, useAsync } from "../components/ui";

const KINDS = [["", "All"], ["trend", "Trends"], ["opportunity", "Opportunities"], ["pain_point", "Pain points"], ["observation", "Observations"], ["competitor_content", "Competitor content"]] as const;
const urls = (s: string) => s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

export function Research() {
  const { me, status } = useSession();
  const comps = useAsync(() => api.get<{ competitors: any[] }>("/research/competitors"));
  const [kind, setKind] = useState("");
  const notes = useAsync(() => api.get<{ notes: any[] }>(`/research/notes${kind ? `?kind=${kind}` : ""}`), [kind]);
  const strategies = useAsync(() => api.get<{ strategies: any[] }>("/strategies"));
  const [focus, setFocus] = useState("");
  const [c, setC] = useState({ name: "", instagramHandle: "", website: "", market: "", positioning: "", sources: "" });
  const [n, setN] = useState({ kind: "trend", title: "", body: "", sources: "", competitorId: "" });
  return (
    <>
      <div className="page-head">
        <div><h1>Competitor Research</h1><p>Only sourced findings are stored. Public information only — no private analytics are claimed.</p></div>
        {canEdit(me) && (
          <div className="row">
            <input type="text" style={{ width: 280 }} value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="Focus (optional), e.g. UAE med spas" />
            <ActionButton className="btn primary" disabled={!status?.ai.configured} title={status?.ai.configured ? "" : "Needs ANTHROPIC_API_KEY on the server, or run from Claude Code"}
              onRun={async () => { await api.post("/agents/competitor_researcher/run", { focus }); toast("info", "Competitor Researcher started — results appear here as it finishes (see AI Agents for progress)."); }}>
              Run Competitor Researcher
            </ActionButton>
          </div>
        )}
      </div>
      <div className="grid g2" style={{ alignItems: "start" }}>
        <div className="stack" style={{ gap: 16 }}>
          <div className="card">
            <div className="card-head"><h2>Competitors</h2></div>
            {comps.error && <Banner kind="error">{comps.error}</Banner>}
            {comps.loading && !comps.data ? <Loading /> : comps.data?.competitors.length === 0 ? <Empty title="No competitors tracked">Run the researcher or add one manually below.</Empty> : (
              <table className="tbl"><thead><tr><th>Name</th><th>Market</th><th>Positioning</th><th className="num">Notes</th></tr></thead>
                <tbody>{comps.data?.competitors.map((x) => (
                  <tr key={x.id}>
                    <td><b>{x.name}</b><div className="small faint">{x.instagram_handle && `@${x.instagram_handle.replace(/^@/, "")}`} {x.website && <a href={x.website} target="_blank" rel="noreferrer">site</a>}</div></td>
                    <td>{x.market ?? "—"}</td>
                    <td className="small">{x.positioning || "—"}<div className="faint">{x.sources.length} source{x.sources.length === 1 ? "" : "s"}</div></td>
                    <td className="num">{x.note_count}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </div>
          {canEdit(me) && (
            <div className="card">
              <div className="card-head"><h3>Add competitor</h3></div>
              <div className="grid g2">
                <label className="field">Name<input type="text" value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} /></label>
                <label className="field">Instagram handle<input type="text" value={c.instagramHandle} onChange={(e) => setC({ ...c, instagramHandle: e.target.value })} /></label>
                <label className="field">Website<input type="url" value={c.website} onChange={(e) => setC({ ...c, website: e.target.value })} /></label>
                <label className="field">Market<input type="text" value={c.market} onChange={(e) => setC({ ...c, market: e.target.value })} placeholder="US, UK, UAE…" /></label>
              </div>
              <label className="field" style={{ marginTop: 10 }}>Positioning<textarea value={c.positioning} onChange={(e) => setC({ ...c, positioning: e.target.value })} /></label>
              <label className="field" style={{ marginTop: 10 }}>Source URLs<input type="text" value={c.sources} onChange={(e) => setC({ ...c, sources: e.target.value })} placeholder="https://… https://…" /></label>
              <ActionButton className="btn" disabled={c.name.length < 2} onRun={async () => {
                await api.post("/research/competitors", { ...c, instagramHandle: c.instagramHandle || null, website: c.website || null, market: c.market || null, sources: urls(c.sources) });
                setC({ name: "", instagramHandle: "", website: "", market: "", positioning: "", sources: "" });
                toast("ok", "Competitor saved."); comps.reload();
              }}>Save competitor</ActionButton>
            </div>
          )}
        </div>
        <div className="stack" style={{ gap: 16 }}>
          <div className="card">
            <div className="card-head"><h2>Findings</h2><div className="tabs">{KINDS.map(([v, l]) => <button key={v} className={kind === v ? "on" : ""} onClick={() => setKind(v)}>{l}</button>)}</div></div>
            {notes.error && <Banner kind="error">{notes.error}</Banner>}
            {notes.loading && !notes.data ? <Loading /> : notes.data?.notes.length === 0 ? <Empty title="No findings yet" /> : (
              <div className="stack" style={{ maxHeight: 560, overflow: "auto" }}>
                {notes.data?.notes.map((x) => (
                  <div key={x.id} className="flag">
                    <div className="row"><span className="chip">{x.kind.replace("_", " ")}</span><b>{x.title}</b>{x.competitor_name && <span className="small faint">· {x.competitor_name}</span>}</div>
                    <div className="small" style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>{x.body}</div>
                    <div className="small faint" style={{ marginTop: 4 }}>{fmtDate(x.created_at)} · {x.sources.map((s: string, i: number) => <a key={s} href={s} target="_blank" rel="noreferrer" style={{ marginRight: 6 }}>source {i + 1}</a>)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
          {canEdit(me) && (
            <div className="card">
              <div className="card-head"><h3>Add finding</h3></div>
              <div className="grid g2">
                <label className="field">Kind<select value={n.kind} onChange={(e) => setN({ ...n, kind: e.target.value })}>{KINDS.slice(1).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                <label className="field">Competitor (optional)<select value={n.competitorId} onChange={(e) => setN({ ...n, competitorId: e.target.value })}><option value="">—</option>{comps.data?.competitors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              </div>
              <label className="field" style={{ marginTop: 10 }}>Title<input type="text" value={n.title} onChange={(e) => setN({ ...n, title: e.target.value })} /></label>
              <label className="field" style={{ marginTop: 10 }}>Finding<textarea value={n.body} onChange={(e) => setN({ ...n, body: e.target.value })} /></label>
              <label className="field" style={{ marginTop: 10 }}>Source URLs (required)<input type="text" value={n.sources} onChange={(e) => setN({ ...n, sources: e.target.value })} /></label>
              <ActionButton className="btn" disabled={!urls(n.sources).length || n.title.length < 3} onRun={async () => {
                await api.post("/research/notes", { kind: n.kind, title: n.title, body: n.body, sources: urls(n.sources), competitorId: n.competitorId || null });
                setN({ ...n, title: "", body: "", sources: "" }); toast("ok", "Finding saved."); notes.reload();
              }}>Save finding</ActionButton>
            </div>
          )}
          <div className="card">
            <div className="card-head"><h3>Strategies</h3></div>
            {strategies.data?.strategies.length === 0 ? <div className="small faint">No strategies yet — run the Growth Strategist.</div> : strategies.data?.strategies.map((s) => (
              <details key={s.id} style={{ marginBottom: 8 }}>
                <summary><b>{s.title}</b> <span className="small faint">· {s.period_type} of {s.period_start?.slice(0, 10)}</span></summary>
                <pre className="json">{JSON.stringify(s.body, null, 2)}</pre>
              </details>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
