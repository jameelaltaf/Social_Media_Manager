import { useEffect, useState } from "react";
import { api, canEdit, fmtDate } from "../api";
import { useSession } from "../session";
import { ActionButton, Banner, Loading, Modal, Status, toast, useAsync } from "../components/ui";

interface AgentInfo { key: string; name: string; duties: string[]; lastRun: any; running: number }

export function Agents() {
  const { me } = useSession();
  const agents = useAsync(() => api.get<{ aiConfigured: boolean; agents: AgentInfo[] }>("/agents"));
  const runs = useAsync(() => api.get<{ runs: any[] }>("/agents/runs"));
  const [open, setOpen] = useState<string | null>(null);
  const anyRunning = agents.data?.agents.some((a) => a.running > 0);
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(() => { agents.reload(); runs.reload(); }, 5000);
    return () => clearInterval(t);
  }, [anyRunning]);
  const start = async (key: string, body: Record<string, unknown> = {}) => {
    await api.post(`/agents/${key}/run`, body);
    toast("info", "Agent started. Progress appears below.");
    agents.reload(); runs.reload();
  };
  const inputs: Record<string, { label: string; run: () => Promise<void> }> = {
    growth_strategist: { label: "Build this month's strategy", run: () => start("growth_strategist") },
    competitor_researcher: { label: "Run research", run: () => start("competitor_researcher") },
    content_strategist: { label: "Plan next week", run: () => start("content_strategist") },
    analytics_specialist: { label: "Weekly report", run: () => start("analytics_specialist", { period: "week" }) },
  };
  return (
    <>
      <div className="page-head"><div><h1>AI Agents</h1><p>Agents draft, research and analyse. They can never approve or publish.</p></div></div>
      {agents.data && !agents.data.aiConfigured && <Banner kind="info">Server-side agents need ANTHROPIC_API_KEY. Without it, run agents from Claude Code with an agent API token — their runs are recorded here too.</Banner>}
      {agents.error && <Banner kind="error">{agents.error}</Banner>}
      {agents.loading && !agents.data ? <div className="card"><Loading rows={4} /></div> : (
        <div className="grid g3" style={{ marginTop: 16 }}>
          {agents.data?.agents.map((a) => (
            <div key={a.key} className="card">
              <div className="card-head"><h3>{a.name}</h3>{a.running > 0 ? <Status value="RUNNING" /> : a.lastRun ? <Status value={a.lastRun.status} /> : <span className="badge b-neutral">idle</span>}</div>
              <ul className="small muted" style={{ margin: "0 0 10px 18px", padding: 0 }}>{a.duties.map((d) => <li key={d}>{d}</li>)}</ul>
              <div className="small faint">Last run: {a.lastRun ? `${a.lastRun.task} · ${fmtDate(a.lastRun.started_at)}` : "never"}</div>
              {a.lastRun?.error && <div className="small" style={{ color: "#ffb4b6", marginTop: 4 }}>{a.lastRun.error}</div>}
              <div className="row" style={{ marginTop: 12 }}>
                {inputs[a.key] && canEdit(me) && <ActionButton className="btn sm primary" disabled={!agents.data?.aiConfigured || a.running > 0} onRun={inputs[a.key].run}>{inputs[a.key].label}</ActionButton>}
                {!inputs[a.key] && <span className="small faint">Runs per post from the Approval Center (Regenerate with AI).</span>}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Run history</h2><button className="btn sm ghost" onClick={runs.reload}>Refresh</button></div>
        {runs.loading && !runs.data ? <Loading /> : (
          <table className="tbl"><thead><tr><th>Agent</th><th>Task</th><th>Trigger</th><th>Status</th><th>Started</th><th>Finished</th></tr></thead>
            <tbody>{runs.data?.runs.map((r) => (
              <tr key={r.id} style={{ cursor: "pointer" }} onClick={() => setOpen(r.id)}>
                <td>{r.agent.replace(/_/g, " ")}</td><td>{r.task}</td><td>{r.trigger}</td><td><Status value={r.status} /></td><td className="small">{fmtDate(r.started_at)}</td><td className="small">{fmtDate(r.finished_at)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {runs.data?.runs.length === 0 && <div className="small faint">No runs yet.</div>}
      </div>
      {open && <RunModal id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function RunModal({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useAsync(() => api.get<{ run: any; logs: any[] }>(`/agents/runs/${id}`), [id]);
  return (
    <Modal title="Agent run" onClose={onClose}>
      {q.loading ? <Loading /> : q.error ? <Banner kind="error">{q.error}</Banner> : (
        <div className="stack">
          <div className="row"><b>{q.data!.run.agent}</b><Status value={q.data!.run.status} /><span className="small faint">{q.data!.run.task}</span></div>
          {q.data!.run.error && <Banner kind="error">{q.data!.run.error}</Banner>}
          <div className="timeline">{q.data!.logs.map((l) => <div key={l.id} className="small"><span className={l.level === "error" ? "" : "faint"}>{new Date(l.at ?? l.created_at).toLocaleTimeString()}</span> {l.message}</div>)}</div>
          {q.data!.run.output && <details><summary className="small">Output</summary><pre className="json">{JSON.stringify(q.data!.run.output, null, 2)}</pre></details>}
        </div>
      )}
    </Modal>
  );
}
