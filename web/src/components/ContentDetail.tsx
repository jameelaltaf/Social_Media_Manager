import { useEffect, useMemo, useState } from "react";
import { api, canApprove, canEdit, describeError, fmtDate, type Content } from "../api";
import { useSession } from "../session";
import { ActionButton, Banner, Loading, Status, toast, useAsync } from "./ui";
import { Preview } from "./Preview";

interface Detail {
  item: Content;
  approvals: any[];
  attempts: any[];
  revisions: { revision: number; content_hash: string; created_by: string; created_at: string }[];
  audit: any[];
}

/** Full review surface for one content item: preview, safety flags, clinician review, approval decision, edits and history. */
export function ContentDetail({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const { me } = useSession();
  const { data, error, loading, reload } = useAsync(() => api.get<Detail>(`/content/${id}`), [id]);
  const [tab, setTab] = useState<"review" | "edit" | "history">("review");
  const changed = async () => {
    await reload();
    onChanged?.();
  };
  if (loading && !data) return <div className="card"><Loading rows={6} /></div>;
  if (error) return <Banner kind="error">{error}</Banner>;
  if (!data) return null;
  const { item } = data;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card">
        <div className="row">
          <span className="mono faint">{item.code}</span>
          <Status value={item.approval_status} />
          <Status value={item.publish_status} />
          <span className="chip">rev {item.revision}</span>
          <span className="spacer" />
          <div className="tabs">
            {(["review", "edit", "history"] as const).map((t) => (
              <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
            ))}
          </div>
        </div>
        <h2 style={{ marginTop: 10 }}>{item.title}</h2>
        <div className="muted small">{item.pillar} · {item.audience || "all audiences"} · suggested {fmtDate(item.suggested_publish_at, item.timezone)} ({item.timezone})</div>
        {item.permalink && (
          <Banner kind="ok">Published and confirmed by Meta — media ID <span className="mono">{item.published_media_id}</span> · <a href={item.permalink} target="_blank" rel="noreferrer">view on Instagram</a> · {fmtDate(item.published_at)}</Banner>
        )}
      </div>
      {tab === "review" && <Review d={data} onChanged={changed} />}
      {tab === "edit" && (canEdit(me) ? <Editor item={item} onChanged={changed} /> : <Banner kind="info">Your role is read-only.</Banner>)}
      {tab === "history" && <History d={data} onChanged={changed} />}
    </div>
  );
}

function Review({ d, onChanged }: { d: Detail; onChanged: () => Promise<void> }) {
  const { me } = useSession();
  const item = d.item;
  return (
    <div className="grid" style={{ gridTemplateColumns: "minmax(300px, 380px) minmax(0, 1fr)", alignItems: "start" }}>
      <div className="stack">
        <Preview item={item} />
        <div className="small faint">Preview shows the stored files and the exact caption that will be sent to Instagram.</div>
      </div>
      <div className="stack" style={{ gap: 14 }}>
        {item.publishProblems.length > 0 && (
          <Banner kind="warn"><b>Not publishable yet:</b><ul style={{ margin: "4px 0 0 18px", padding: 0 }}>{item.publishProblems.map((p) => <li key={p}>{p}</li>)}</ul></Banner>
        )}
        <Flags item={item} onChanged={onChanged} />
        {canApprove(me) || canEdit(me) ? <DecisionPanel item={item} onChanged={onChanged} /> : <Banner kind="info">Viewers can't make approval decisions.</Banner>}
        <Production item={item} onChanged={onChanged} />
        <Brief item={item} />
      </div>
    </div>
  );
}

function Flags({ item, onChanged }: { item: Content; onChanged: () => Promise<void> }) {
  const { me } = useSession();
  const [note, setNote] = useState("");
  const reviewed = item.clinical_review && item.clinical_review.content_hash === item.content_hash;
  if (!item.safety_flags.length && !item.requires_clinical_review) {
    return <Banner kind="ok">No sensitive medical or advertising claims detected by the automated check. A human still reviews every post.</Banner>;
  }
  return (
    <div className="card">
      <div className="card-head"><h3>Claim & clinical safety review</h3>{item.requires_clinical_review && <span className={`badge ${reviewed ? "b-approved" : "b-rejected"}`}>{reviewed ? "clinician reviewed" : "clinician review required"}</span>}</div>
      <div className="stack">
        {item.safety_flags.map((f) => (
          <div key={f.id} className={`flag ${f.severity}`}>
            <div className="row"><b className="small">{f.severity.toUpperCase()}</b><span className="small">{f.message}</span></div>
            <div className="match">matched: “{f.match}”</div>
          </div>
        ))}
      </div>
      {item.requires_clinical_review && !reviewed && (
        <div className="stack" style={{ marginTop: 12 }}>
          {item.clinical_review && <div className="small faint">An earlier clinician review exists for a previous version; the content changed since.</div>}
          {me.clinicalReviewer ? (
            <>
              <label className="field">Clinician note (what you checked)<textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Treatment statements are general, no outcome promises, consent not required (no patient imagery)." /></label>
              <ActionButton className="btn primary" onRun={async () => {
                await api.post(`/content/${item.id}/clinical-review`, { expectedHash: item.content_hash, note });
                toast("ok", "Clinical review recorded for this exact version.");
                await onChanged();
              }}>Record clinical review for revision {item.revision}</ActionButton>
            </>
          ) : (
            <div className="small muted">A user with the clinical-reviewer flag must review this version before it can be approved.</div>
          )}
        </div>
      )}
      {reviewed && <div className="small muted" style={{ marginTop: 10 }}>Reviewed by {item.clinical_review!.byName} · {fmtDate(item.clinical_review!.at)}{item.clinical_review!.note ? ` — “${item.clinical_review!.note}”` : ""}</div>}
    </div>
  );
}

function errText(e: unknown): string {
  if (!e) return "no details";
  if (typeof e === "string") return e;
  const o = e as Record<string, any>;
  return o.message ?? o.error?.message ?? JSON.stringify(o);
}

function toLocalInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function DecisionPanel({ item, onChanged }: { item: Content; onChanged: () => Promise<void> }) {
  const { me, status } = useSession();
  const [comment, setComment] = useState("");
  const [when, setWhen] = useState(toLocalInput(item.suggested_publish_at));
  const [ack, setAck] = useState<string[]>([]);
  const [confirmText, setConfirmText] = useState("");
  useEffect(() => {
    setAck([]);
    setConfirmText("");
    setWhen(toLocalInput(item.suggested_publish_at));
  }, [item.content_hash, item.suggested_publish_at]);

  const done = item.publish_status === "PUBLISHED" || item.publish_status === "PUBLISHING";
  if (done) return null;
  const approver = canApprove(me);
  const allAck = item.safety_flags.every((f) => ack.includes(f.id));
  const clinicalOk = !item.requires_clinical_review || item.clinical_review?.content_hash === item.content_hash;
  const publishable = item.publishProblems.length === 0;
  const igReady = status?.instagram.configured && status.mediaPubliclyReachable;
  const blockers = [
    !publishable && "fix the publishing problems above",
    !allAck && "acknowledge every flagged claim",
    !clinicalOk && "get clinician review of this version",
    !igReady && (!status?.instagram.configured ? "connect the Instagram account (Settings)" : "set a public https PUBLIC_BASE_URL so Meta can fetch media"),
  ].filter(Boolean) as string[];

  const send = async (action: string, extra: Record<string, unknown> = {}) => {
    const r = await api.post<{ result: any }>(`/content/${item.id}/decision`, {
      action, expectedHash: item.content_hash, expectedRevision: item.revision, comment, acknowledgedFlags: ack, ...extra,
    });
    const pub = r.result?.publish;
    if (pub?.status === "SUCCEEDED") toast("ok", `Published — Meta confirmed media ID ${pub.igMediaId}`);
    else if (pub) toast("error", `Approved, but publishing ${pub.status === "UNKNOWN" ? "has an unknown outcome — check with Meta in History" : "failed"}: ${errText(pub.error)}`);
    else toast("ok", `Decision recorded: ${action.replace(/_/g, " ").toLowerCase()}`);
    setComment("");
    await onChanged();
  };

  return (
    <div className="card">
      <div className="card-head"><h3>Approval decision</h3><span className="small faint mono">binds to hash {item.content_hash.slice(0, 12)}… · rev {item.revision}</span></div>
      {item.approval_status === "APPROVED" && (
        <Banner kind="info">Approved{item.publish_status === "SCHEDULED" ? " and scheduled" : ""}. Any edit to caption, media, account or date will cancel this approval and require a new one.</Banner>
      )}
      {item.safety_flags.length > 0 && approver && (
        <div className="stack" style={{ margin: "10px 0" }}>
          {item.safety_flags.map((f) => (
            <label key={f.id} className="row small" style={{ alignItems: "flex-start" }}>
              <input type="checkbox" checked={ack.includes(f.id)} onChange={(e) => setAck(e.target.checked ? [...ack, f.id] : ack.filter((x) => x !== f.id))} />
              <span>I reviewed: {f.message} (“{f.match}”)</span>
            </label>
          ))}
        </div>
      )}
      <label className="field" style={{ marginTop: 8 }}>Comment {item.approval_status !== "CHANGES_REQUESTED" && "(required when requesting changes)"}
        <textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What should change, or a note for the audit trail" />
      </label>
      {approver && (
        <>
          <div className="grid g2" style={{ marginTop: 12 }}>
            <label className="field">Schedule for (your local time)
              <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            </label>
            <label className="field">Type PUBLISH to enable immediate publishing
              <input type="text" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="PUBLISH" />
            </label>
          </div>
          {blockers.length > 0 && <div className="small faint" style={{ marginTop: 8 }}>To approve: {blockers.join(" · ")}.</div>}
        </>
      )}
      <div className="row" style={{ marginTop: 14 }}>
        {approver && (
          <>
            <ActionButton className="btn good" disabled={blockers.length > 0 || confirmText !== "PUBLISH"}
              confirm={`Publish "${item.title}" to @${item.ig_username ?? status?.instagram.expectedUsername} now? This posts publicly on Instagram.`}
              onRun={() => send("APPROVE_PUBLISH")}>Approve & Publish now</ActionButton>
            <ActionButton className="btn primary" disabled={blockers.length > 0 || !when}
              onRun={() => send("APPROVE_SCHEDULE", { scheduledFor: new Date(when).toISOString() })}>Approve & Schedule</ActionButton>
            <ActionButton className="btn" disabled={!comment.trim()} onRun={() => send("REQUEST_CHANGES")}>Request changes</ActionButton>
            <ActionButton className="btn danger" confirm="Reject this content?" onRun={() => send("REJECT")}>Reject</ActionButton>
          </>
        )}
        <ActionButton className="btn ghost" onRun={() => send("SAVE_DRAFT")}>Save as draft</ActionButton>
      </div>
    </div>
  );
}

function Production({ item, onChanged }: { item: Content; onChanged: () => Promise<void> }) {
  const { me, status } = useSession();
  const [direction, setDirection] = useState("");
  const [busyUpload, setBusyUpload] = useState(false);
  if (!canEdit(me) || item.publish_status === "PUBLISHED") return null;
  const attach = async (file: File) => {
    setBusyUpload(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const { media } = await api.upload<{ media: { id: string; mime: string } }>("/media", fd);
      const isVideo = media.mime.startsWith("video/");
      const existing = item.media.map((m) => ({ mediaId: m.media_asset_id, role: m.role as "image" | "slide" | "video" | "cover" }));
      let next: { mediaId: string; role: string }[];
      if (item.format === "CAROUSEL") next = [...existing, { mediaId: media.id, role: "slide" }];
      else if (item.format === "REEL") {
        const role = isVideo ? "video" : "cover";
        next = [...existing.filter((m) => m.role !== role), { mediaId: media.id, role }];
      } else next = [{ mediaId: media.id, role: isVideo ? "video" : "image" }];
      await api.patch(`/content/${item.id}`, { media: next });
      toast("ok", "Media attached. The item needs (re-)approval.");
      await onChanged();
    } catch (e) {
      toast("error", describeError(e));
    } finally {
      setBusyUpload(false);
    }
  };
  return (
    <div className="card">
      <div className="card-head"><h3>Production</h3></div>
      <div className="stack">
        <div className="row">
          <ActionButton className="btn" onRun={async () => { await api.post(`/content/${item.id}/render`); toast("ok", "Creative rendered from the brand templates."); await onChanged(); }}>
            Render {item.format === "REEL" ? "motion Reel" : item.format === "CAROUSEL" ? "carousel slides" : "image"} from template
          </ActionButton>
          <label className="btn">
            {busyUpload ? "Uploading…" : "Upload media"}
            <input type="file" accept="image/*,video/mp4,video/quicktime" hidden onChange={(e) => e.target.files?.[0] && attach(e.target.files[0])} />
          </label>
        </div>
        <label className="field">Direction for the Copywriter & Creative Director (AI rewrite)
          <textarea value={direction} onChange={(e) => setDirection(e.target.value)} placeholder="e.g. Make the hook about no-show rates; keep it under 125 characters." />
        </label>
        <div className="row">
          <ActionButton className="btn" disabled={!status?.ai.configured}
            title={status?.ai.configured ? "" : "Server-side AI not configured (ANTHROPIC_API_KEY)"}
            onRun={async () => { await api.post(`/content/${item.id}/produce`, { direction }); toast("ok", "Copy and creative regenerated — review before approving."); setDirection(""); await onChanged(); }}>
            Regenerate with AI agents
          </ActionButton>
          {!status?.ai.configured && <span className="small faint">AI agents run server-side only when ANTHROPIC_API_KEY is set; otherwise run them from Claude Code.</span>}
        </div>
      </div>
    </div>
  );
}

function Brief({ item }: { item: Content }) {
  return (
    <div className="card">
      <div className="card-head"><h3>Creative brief</h3></div>
      <div className="stack small">
        {item.hook && <div><b>Hook:</b> {item.hook}</div>}
        {item.concept && <div><b>Concept:</b> {item.concept}</div>}
        {item.creative_direction && <div><b>Creative direction:</b> {item.creative_direction}</div>}
        {item.cta && <div><b>CTA:</b> {item.cta}</div>}
        {item.slides && item.slides.length > 0 && (
          <div><b>Slides</b><ol style={{ margin: "4px 0 0 18px", padding: 0 }}>{item.slides.map((s, i) => <li key={i}><b>{s.headline}</b>{s.body ? ` — ${s.body}` : ""}{s.bullets?.length ? ` (${s.bullets.join(" · ")})` : ""}</li>)}</ol></div>
        )}
        {item.storyboard && (
          <div>
            <b>Reel storyboard</b> <span className="faint">— a storyboard is a plan, not a video. Video exists only when a file is attached above.</span>
            <table className="tbl" style={{ marginTop: 6 }}>
              <thead><tr><th>#</th><th>Sec</th><th>Visual</th><th>On-screen text</th><th>Voiceover</th></tr></thead>
              <tbody>{item.storyboard.scenes.map((s, i) => <tr key={i}><td>{i + 1}</td><td>{s.durationSeconds}</td><td>{s.visual}</td><td>{s.onScreenText}</td><td>{s.voiceover}</td></tr>)}</tbody>
            </table>
            {item.storyboard.musicDirection && <div style={{ marginTop: 6 }}><b>Music:</b> {item.storyboard.musicDirection}</div>}
            {item.storyboard.generationPrompts?.length > 0 && (
              <div style={{ marginTop: 6 }}><b>Video generation prompts</b><ol style={{ margin: "4px 0 0 18px", padding: 0 }}>{item.storyboard.generationPrompts.map((p, i) => <li key={i} className="mono">{p}</li>)}</ol></div>
            )}
          </div>
        )}
        {item.notes && <div><b>Notes:</b> {item.notes}</div>}
      </div>
    </div>
  );
}

function Editor({ item, onChanged }: { item: Content; onChanged: () => Promise<void> }) {
  const init = useMemo(() => ({
    title: item.title, hook: item.hook, caption: item.caption, cta: item.cta, hashtags: item.hashtags.join(" "),
    pillar: item.pillar, audience: item.audience, when: toLocalInput(item.suggested_publish_at), notes: item.notes,
  }), [item]);
  const [f, setF] = useState(init);
  useEffect(() => setF(init), [init]);
  const { status } = useSession();
  const dirty = JSON.stringify(f) !== JSON.stringify(init);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const locked = item.publish_status === "PUBLISHED" || item.publish_status === "PUBLISHING";
  const captionLen = (f.caption + "\n\n" + f.hashtags).length;
  return (
    <div className="card">
      {locked && <Banner kind="info">Published or publishing content can't be edited.</Banner>}
      {item.approval_status === "APPROVED" && <Banner kind="warn">This item is approved. Saving changes cancels the approval and it must be approved again.</Banner>}
      <div className="grid g2" style={{ marginTop: 12 }}>
        <label className="field">Title<input type="text" value={f.title} onChange={set("title")} disabled={locked} /></label>
        <label className="field">Pillar
          <select value={f.pillar} onChange={set("pillar")} disabled={locked}>{(status?.pillars ?? [f.pillar]).map((p) => <option key={p}>{p}</option>)}</select>
        </label>
        <label className="field">Hook<input type="text" value={f.hook} onChange={set("hook")} disabled={locked} /></label>
        <label className="field">Audience<input type="text" value={f.audience} onChange={set("audience")} disabled={locked} /></label>
        <label className="field">CTA<input type="text" value={f.cta} onChange={set("cta")} disabled={locked} /></label>
        <label className="field">Suggested publish time<input type="datetime-local" value={f.when} onChange={set("when")} disabled={locked} /></label>
      </div>
      <label className="field" style={{ marginTop: 12 }}>Caption <span className={captionLen > 2200 ? "" : "faint"}>{captionLen}/2200 incl. hashtags</span>
        <textarea rows={9} value={f.caption} onChange={set("caption")} disabled={locked} />
      </label>
      <label className="field" style={{ marginTop: 12 }}>Hashtags (space separated, without #) <span className="faint">{f.hashtags.split(/\s+/).filter(Boolean).length}/30</span>
        <input type="text" value={f.hashtags} onChange={set("hashtags")} disabled={locked} />
      </label>
      <label className="field" style={{ marginTop: 12 }}>Internal notes<textarea value={f.notes} onChange={set("notes")} disabled={locked} /></label>
      <div className="row" style={{ marginTop: 14 }}>
        <ActionButton className="btn primary" disabled={!dirty || locked} onRun={async () => {
          await api.patch(`/content/${item.id}`, {
            title: f.title, hook: f.hook, caption: f.caption, cta: f.cta, pillar: f.pillar, audience: f.audience, notes: f.notes,
            hashtags: f.hashtags.split(/\s+/).map((h) => h.replace(/^#/, "")).filter(Boolean),
            suggestedPublishAt: f.when ? new Date(f.when).toISOString() : null,
          });
          toast("ok", "Saved as a new revision.");
          await onChanged();
        }}>Save new revision</ActionButton>
        <button className="btn ghost" disabled={!dirty} onClick={() => setF(init)}>Discard</button>
      </div>
    </div>
  );
}

function History({ d, onChanged }: { d: Detail; onChanged: () => Promise<void> }) {
  const { me } = useSession();
  return (
    <div className="grid g2" style={{ alignItems: "start" }}>
      <div className="stack">
        <div className="card">
          <div className="card-head"><h3>Approvals</h3></div>
          {d.approvals.length === 0 ? <div className="small faint">No decisions yet.</div> : (
            <div className="timeline">
              {d.approvals.map((a) => (
                <div key={a.id} className="small">
                  <div className="row"><b>{a.action.replace(/_/g, " ")}</b><span className="faint">by {a.decided_by_name} · {fmtDate(a.decided_at)}</span></div>
                  <div className="faint mono">rev {a.revision} · {a.content_hash.slice(0, 12)}…{a.scheduled_for ? ` · for ${fmtDate(a.scheduled_for)}` : ""}</div>
                  {a.comment && <div>“{a.comment}”</div>}
                  {a.invalidated_at && <div className="faint">Invalidated {fmtDate(a.invalidated_at)}: {a.invalidated_reason}</div>}
                  {a.consumed_at && <div className="faint">Used for publishing {fmtDate(a.consumed_at)}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-head"><h3>Publish attempts</h3></div>
          {d.attempts.length === 0 ? <div className="small faint">Never attempted.</div> : d.attempts.map((t) => (
            <div key={t.id} className="flag" style={{ marginBottom: 8 }}>
              <div className="row"><Status value={t.status} /><span className="small">stage {t.stage}</span><span className="small faint">{fmtDate(t.started_at)} · {t.triggered_by}</span></div>
              {t.ig_media_id && <div className="small mono">Meta media ID {t.ig_media_id}</div>}
              {t.error && <div className="small" style={{ color: "#ffb4b6" }}>{t.error.message ?? JSON.stringify(t.error)}</div>}
              {t.status === "UNKNOWN" && canApprove(me) && (
                <ActionButton className="btn sm" onRun={async () => { const r = await api.post<any>(`/publish-attempts/${t.id}/reconcile`); toast("info", r.message ?? (r.published ? `Meta confirms it was published: ${r.igMediaId}` : `Not published (container status ${r.containerStatus ?? "unknown"}). You can retry.`)); await onChanged(); }}>Check with Meta</ActionButton>
              )}
            </div>
          ))}
          {d.item.publish_status === "FAILED" && canApprove(me) && (
            <ActionButton className="btn primary sm" onRun={async () => { const r = await api.post<any>(`/content/${d.item.id}/retry-publish`); toast(r.result?.status === "SUCCEEDED" ? "ok" : "error", r.result?.status === "SUCCEEDED" ? `Published — Meta confirmed ${r.result.igMediaId}` : `Retry failed: ${errText(r.result?.error)}`); await onChanged(); }}>Retry publishing with the same approval</ActionButton>
          )}
        </div>
      </div>
      <div className="stack">
        <div className="card">
          <div className="card-head"><h3>Revisions</h3></div>
          <table className="tbl"><thead><tr><th>Rev</th><th>Hash</th><th>By</th><th>When</th></tr></thead>
            <tbody>{d.revisions.map((r) => <tr key={r.revision}><td>{r.revision}</td><td className="mono">{r.content_hash.slice(0, 12)}…</td><td>{r.created_by}</td><td>{fmtDate(r.created_at)}</td></tr>)}</tbody>
          </table>
        </div>
        <div className="card">
          <div className="card-head"><h3>Audit trail</h3></div>
          <div className="timeline">
            {d.audit.map((e) => (
              <div key={e.id} className="small"><b>{e.action}</b> <span className="faint">· {e.actor_label || e.actor_id} ({e.actor_type}) · {fmtDate(e.at)}</span></div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
