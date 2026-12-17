import { useCallback, useEffect, useState } from "react";
import { api, ApiError, describeError, type Me } from "./api";
import { SessionCtx, type StatusInfo } from "./session";
import { ActionButton, Banner, Spinner, Toaster } from "./components/ui";
import { Overview } from "./pages/Overview";
import { Calendar } from "./pages/Calendar";
import { Approvals } from "./pages/Approvals";
import { Studio } from "./pages/Studio";
import { Research } from "./pages/Research";
import { Analytics } from "./pages/Analytics";
import { Agents } from "./pages/Agents";
import { Settings } from "./pages/Settings";

const NAV = [
  ["overview", "Overview"], ["calendar", "Content Calendar"], ["approvals", "Approval Center"], ["studio", "Content Studio"],
  ["research", "Competitor Research"], ["analytics", "Analytics"], ["agents", "AI Agents"], ["settings", "Settings"],
] as const;

function useHash() {
  const [h, setH] = useState(window.location.hash || "#/overview");
  useEffect(() => {
    const f = () => setH(window.location.hash || "#/overview");
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  const go = useCallback((x: string) => { window.location.hash = x; }, []);
  return [h, go] as const;
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [status, setStatus] = useState<StatusInfo | null>(null);
  const [pending, setPending] = useState(0);
  const [hash, go] = useHash();
  const refreshStatus = useCallback(() => {
    api.get<StatusInfo>("/status").then(setStatus).catch(() => undefined);
    api.get<{ items: unknown[] }>("/content?status=PENDING_APPROVAL").then((r) => setPending(r.items.length)).catch(() => undefined);
  }, []);
  useEffect(() => {
    api.get<{ user?: Me }>("/auth/me").then((r) => setMe(r.user ?? null)).catch(() => setMe(null));
  }, []);
  useEffect(() => { if (me) refreshStatus(); }, [me, refreshStatus, hash]);

  if (me === undefined) return <div className="login"><Spinner /></div>;
  if (me === null) return <Login onIn={setMe} />;

  const [, page = "overview", id] = hash.split("/");
  return (
    <SessionCtx.Provider value={{ me, status, refreshStatus }}>
      <div className="layout">
        <aside className="sidebar">
          <div className="brand"><div className="brand-mark" /><div><b>FIRAS DIGITAL</b><small>Dental & Aesthetics Growth</small></div></div>
          <nav className="nav">
            {NAV.map(([k, l]) => (
              <a key={k} href={`#/${k}`} className={page === k ? "active" : ""}>{l}{k === "approvals" && pending > 0 && <span className="count">{pending}</span>}</a>
            ))}
          </nav>
          <div className="sidebar-foot">
            <div className="row" style={{ gap: 6 }}>
              <span className={`badge ${status?.instagram.configured ? "b-approved" : "b-rejected"}`}>IG {status?.instagram.configured ? "connected" : "not connected"}</span>
              <span className={`badge ${status?.ai.configured ? "b-approved" : "b-neutral"}`}>AI {status?.ai.configured ? "on" : "off"}</span>
            </div>
            <div>{me.name} · {me.role}</div>
            <ActionButton className="btn sm ghost" onRun={async () => { await api.post("/auth/logout"); setMe(null); }}>Sign out</ActionButton>
            <div className="faint">We Grow Dental Practices. You Create Smiles.</div>
          </div>
        </aside>
        <main className="main">
          {page === "overview" && <Overview go={go} />}
          {page === "calendar" && <Calendar go={go} />}
          {page === "approvals" && <Approvals id={id} go={go} />}
          {page === "studio" && <Studio go={go} />}
          {page === "research" && <Research />}
          {page === "analytics" && <Analytics />}
          {page === "agents" && <Agents />}
          {page === "settings" && <Settings />}
        </main>
      </div>
      <Toaster />
    </SessionCtx.Provider>
  );
}

function Login({ onIn }: { onIn: (m: Me) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="login">
      <form className="card stack" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr(null);
        try { const r = await api.post<{ user: Me }>("/auth/login", { email, password }); onIn(r.user); }
        catch (er) { setErr(er instanceof ApiError ? er.message : describeError(er)); }
        finally { setBusy(false); }
      }}>
        <div className="brand"><div className="brand-mark" /><div><b>FIRAS DIGITAL</b><small>Instagram Growth Manager</small></div></div>
        <label className="field">Email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label className="field">Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {err && <Banner kind="error">{err}</Banner>}
        <button className="btn primary" disabled={busy}>{busy && <Spinner />}Sign in</button>
      </form>
    </div>
  );
}
