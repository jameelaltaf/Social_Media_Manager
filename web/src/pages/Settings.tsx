import { useEffect, useState } from "react";
import { api, describeError, fmtDate, type Me } from "../api";
import { useSession } from "../session";
import { ActionButton, Banner, Loading, Modal, toast, useAsync } from "../components/ui";

export function Settings() {
  const { me, status, refreshStatus } = useSession();
  const s = useAsync(() => api.get<{ settings: Record<string, any> }>("/settings"));
  const isOwner = me.role === "owner";
  return (
    <>
      <div className="page-head"><div><h1>Settings</h1><p>Credentials live only in server environment variables and are never shown here.</p></div></div>
      <div className="grid g2" style={{ alignItems: "start" }}>
        <div className="stack" style={{ gap: 16 }}>
          <Connection />
          {s.loading && !s.data ? <div className="card"><Loading /></div> : s.error ? <Banner kind="error">{s.error}</Banner> : s.data && (
            <>
              <JsonSetting k="brand" title="Brand" value={s.data.settings.brand} editable={isOwner} onSaved={() => { s.reload(); refreshStatus(); }}
                hint="Set provisional to false once the original Firas Digital logo, colours and fonts are entered. logoMediaId is the media ID of an uploaded logo." />
              <JsonSetting k="content_targets" title="Weekly content targets" value={s.data.settings.content_targets} editable={isOwner} onSaved={s.reload} hint="Starting targets, adjusted from performance — not quotas." />
              <JsonSetting k="posting" title="Posting" value={s.data.settings.posting} editable={isOwner} onSaved={s.reload} hint="scheduledPublishingEnabled pauses all scheduled publishing when false. Approvals are always required." />
              <JsonSetting k="content_preferences" title="Content preferences" value={s.data.settings.content_preferences} editable={isOwner} onSaved={s.reload} />
            </>
          )}
        </div>
        <div className="stack" style={{ gap: 16 }}>
          {isOwner ? <><Users /><Tokens /></> : <Banner kind="info">Only the owner can manage users and API tokens.</Banner>}
          <div className="card small">
            <div className="card-head"><h3>Your account</h3></div>
            <div>{me.name} · {me.email}</div><div className="faint">Role: {me.role}{me.clinicalReviewer ? " · clinical reviewer" : ""}</div>
            <div className="faint" style={{ marginTop: 6 }}>Scheduler: {status?.scheduler.enabled ? "on" : "off"} · {status?.scheduler.timezone}</div>
          </div>
        </div>
      </div>
    </>
  );
}

function Connection() {
  const { status, refreshStatus } = useSession();
  const [profile, setProfile] = useState<any>(null);
  if (!status) return null;
  const ig = status.instagram;
  return (
    <div className="card">
      <div className="card-head"><h2>Instagram connection</h2><span className={`badge ${ig.configured ? "b-approved" : "b-rejected"}`}>{ig.configured ? "token configured" : "not configured"}</span></div>
      <div className="stack small">
        <div>Official Instagram Graph API · <span className="mono">{ig.graphHost}/{ig.graphVersion}</span></div>
        <div>Expected account: <b>@{ig.expectedUsername}</b> <span className="mono faint">({ig.igUserId ?? "IG_USER_ID not set"})</span></div>
        <div>Last verified: {ig.account ? `@${ig.account.username} · ${fmtDate(ig.account.last_verified_at)}` : "never"}</div>
        <div>Media base URL: <span className="mono">{status.publicBaseUrl}</span> {!status.mediaPubliclyReachable && <span style={{ color: "#fde2ad" }}>— must be public https for Meta to fetch media</span>}</div>
        <div>AI agents: {status.ai.configured ? `on (${status.ai.model})` : "off — ANTHROPIC_API_KEY not set"}</div>
        {!ig.configured && <Banner kind="info">Set META_ACCESS_TOKEN (long-lived token with instagram_basic, instagram_content_publish, instagram_manage_insights, pages_show_list, pages_read_engagement) and IG_USER_ID as server secrets, then restart.</Banner>}
        {profile && <Banner kind="ok">Meta returned @{profile.username} · {profile.followers_count?.toLocaleString()} followers · {profile.media_count} posts</Banner>}
        <ActionButton className="btn sm" disabled={!ig.configured} onRun={async () => { const r = await api.get<{ profile: any }>("/instagram/account"); setProfile(r.profile); refreshStatus(); }}>Verify account with Meta</ActionButton>
      </div>
    </div>
  );
}

function JsonSetting({ k, title, value, editable, onSaved, hint }: { k: string; title: string; value: unknown; editable: boolean; onSaved: () => void; hint?: string }) {
  const [text, setText] = useState(JSON.stringify(value, null, 2));
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setText(JSON.stringify(value, null, 2)), [value]);
  return (
    <div className="card">
      <div className="card-head"><h3>{title}</h3></div>
      {hint && <div className="small faint" style={{ marginBottom: 8 }}>{hint}</div>}
      <textarea className="mono" rows={Math.min(16, text.split("\n").length + 1)} value={text} onChange={(e) => setText(e.target.value)} disabled={!editable} />
      {err && <Banner kind="error">{err}</Banner>}
      {editable && (
        <ActionButton className="btn sm" onRun={async () => {
          let parsed: unknown;
          try { parsed = JSON.parse(text); } catch { setErr("Not valid JSON"); return; }
          try { await api.put(`/settings/${k}`, parsed); setErr(null); toast("ok", `${title} saved.`); onSaved(); } catch (e) { setErr(describeError(e)); }
        }}>Save</ActionButton>
      )}
    </div>
  );
}

function Users() {
  const q = useAsync(() => api.get<{ users: (Me & { active: boolean })[] }>("/users"));
  const [add, setAdd] = useState(false);
  const [u, setU] = useState({ name: "", email: "", password: "", role: "approver", clinicalReviewer: false });
  return (
    <div className="card">
      <div className="card-head"><h2>Users & roles</h2><button className="btn sm" onClick={() => setAdd(true)}>Add user</button></div>
      <div className="small faint" style={{ marginBottom: 8 }}>Owner & approver can approve and publish. Editors create and edit. Viewers read. Clinical reviewers sign off treatment-related claims.</div>
      {q.loading && !q.data ? <Loading /> : (
        <table className="tbl"><thead><tr><th>Name</th><th>Role</th><th>Clinical</th><th>Active</th></tr></thead>
          <tbody>{q.data?.users.map((x) => (
            <tr key={x.id}>
              <td>{x.name}<div className="small faint">{x.email}</div></td>
              <td><select value={x.role} onChange={async (e) => { try { await api.patch(`/users/${x.id}`, { role: e.target.value }); q.reload(); } catch (er) { toast("error", describeError(er)); } }}>{["owner", "approver", "editor", "viewer"].map((r) => <option key={r}>{r}</option>)}</select></td>
              <td><input type="checkbox" checked={x.clinicalReviewer} onChange={async (e) => { try { await api.patch(`/users/${x.id}`, { clinicalReviewer: e.target.checked }); q.reload(); } catch (er) { toast("error", describeError(er)); } }} /></td>
              <td><input type="checkbox" checked={x.active} onChange={async (e) => { try { await api.patch(`/users/${x.id}`, { active: e.target.checked }); q.reload(); } catch (er) { toast("error", describeError(er)); } }} /></td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {add && (
        <Modal title="Add user" onClose={() => setAdd(false)}>
          <div className="stack">
            <label className="field">Name<input type="text" value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} /></label>
            <label className="field">Email<input type="email" value={u.email} onChange={(e) => setU({ ...u, email: e.target.value })} /></label>
            <label className="field">Temporary password (min 10 chars)<input type="password" value={u.password} onChange={(e) => setU({ ...u, password: e.target.value })} /></label>
            <label className="field">Role<select value={u.role} onChange={(e) => setU({ ...u, role: e.target.value })}>{["approver", "editor", "viewer", "owner"].map((r) => <option key={r}>{r}</option>)}</select></label>
            <label className="row small"><input type="checkbox" checked={u.clinicalReviewer} onChange={(e) => setU({ ...u, clinicalReviewer: e.target.checked })} /> Clinical reviewer (licensed clinician)</label>
            <ActionButton className="btn primary" onRun={async () => { await api.post("/users", u); setAdd(false); setU({ name: "", email: "", password: "", role: "approver", clinicalReviewer: false }); q.reload(); toast("ok", "User created."); }}>Create user</ActionButton>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Tokens() {
  const q = useAsync(() => api.get<{ tokens: any[] }>("/tokens"));
  const [name, setName] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  return (
    <div className="card">
      <div className="card-head"><h2>Agent API tokens</h2></div>
      <div className="small faint" style={{ marginBottom: 8 }}>For Claude Code agents. Tokens can read, draft content and log agent runs. They can never approve or publish.</div>
      <div className="row">
        <input type="text" style={{ flex: 1 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Token name, e.g. claude-code-research" />
        <ActionButton className="btn sm" disabled={name.length < 2} onRun={async () => { const r = await api.post<{ token: { token: string } }>("/tokens", { name }); setShown(r.token.token); setName(""); q.reload(); }}>Create</ActionButton>
      </div>
      {shown && <div style={{ marginTop: 10 }}><Banner kind="warn">Copy this token now — it is shown once and only its hash is stored:<div className="mono" style={{ wordBreak: "break-all", marginTop: 6 }}>{shown}</div></Banner></div>}
      <table className="tbl" style={{ marginTop: 10 }}><thead><tr><th>Name</th><th>Created</th><th>Last used</th><th></th></tr></thead>
        <tbody>{q.data?.tokens.map((t) => (
          <tr key={t.id}><td>{t.name}</td><td className="small">{fmtDate(t.created_at)}</td><td className="small">{fmtDate(t.last_used_at)}</td>
            <td>{t.revoked_at ? <span className="faint small">revoked</span> : <ActionButton className="btn sm danger" confirm={`Revoke ${t.name}?`} onRun={async () => { await api.del(`/tokens/${t.id}`); q.reload(); }}>Revoke</ActionButton>}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}
