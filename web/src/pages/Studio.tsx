import { useState } from "react";
import { api, canEdit, fmtDate, type Content, type Format } from "../api";
import { useSession } from "../session";
import { ActionButton, Banner, Empty, Loading, Status, toast, useAsync } from "../components/ui";
import { Thumb } from "../components/Preview";

const blank = { title: "", pillar: "", format: "CAROUSEL" as Format, audience: "", hook: "", concept: "", caption: "", cta: "", hashtags: "", when: "", slides: "", scenes: "", creativeDirection: "" };

/** Parse "Headline | body | bullet; bullet" lines into slides. */
function parseSlides(text: string) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.map((l, i) => {
    const [headline, body = "", bullets = ""] = l.split("|").map((x) => x.trim());
    return { kind: i === 0 ? "cover" : i === lines.length - 1 ? "cta" : bullets ? "list" : "point", headline, body, bullets: bullets ? bullets.split(";").map((b) => b.trim()).filter(Boolean) : [] };
  });
}
/** Parse "seconds | visual | on-screen text | voiceover" lines into storyboard scenes. */
function parseScenes(text: string) {
  return text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const [sec, visual = "", onScreenText = "", voiceover = ""] = l.split("|").map((x) => x.trim());
    return { durationSeconds: Math.max(1, Number(sec) || 3), visual, onScreenText, voiceover };
  });
}

export function Studio({ go }: { go: (h: string) => void }) {
  const { me, status } = useSession();
  const [f, setF] = useState({ ...blank, pillar: status?.pillars[0] ?? "" });
  const [filter, setFilter] = useState("");
  const list = useAsync(() => api.get<{ items: Content[] }>(`/content${filter ? `?format=${filter}` : ""}`), [filter]);
  const [importUrl, setImportUrl] = useState("");
  const [importSource, setImportSource] = useState("higgsfield");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <div className="page-head"><div><h1>Content Studio</h1><p>Write and produce posts. Everything you create goes to the Approval Center as pending.</p></div></div>
      <div className="grid g2" style={{ alignItems: "start", gridTemplateColumns: "minmax(0,1.1fr) minmax(0,1fr)" }}>
        {canEdit(me) ? (
          <div className="card">
            <div className="card-head"><h2>New post</h2></div>
            <div className="grid g2">
              <label className="field">Title<input type="text" value={f.title} onChange={set("title")} placeholder="5 reasons new-patient enquiries stall" /></label>
              <label className="field">Format<select value={f.format} onChange={set("format")}>{["CAROUSEL", "REEL", "IMAGE", "STORY"].map((x) => <option key={x}>{x}</option>)}</select></label>
              <label className="field">Pillar<select value={f.pillar} onChange={set("pillar")}>{status?.pillars.map((p) => <option key={p}>{p}</option>)}</select></label>
              <label className="field">Audience<input type="text" value={f.audience} onChange={set("audience")} placeholder="Cosmetic dentists, UK & UAE" /></label>
              <label className="field">Hook<input type="text" value={f.hook} onChange={set("hook")} /></label>
              <label className="field">Suggested publish time<input type="datetime-local" value={f.when} onChange={set("when")} /></label>
            </div>
            <label className="field" style={{ marginTop: 12 }}>Caption<textarea rows={6} value={f.caption} onChange={set("caption")} /></label>
            <div className="grid g2" style={{ marginTop: 12 }}>
              <label className="field">CTA<input type="text" value={f.cta} onChange={set("cta")} /></label>
              <label className="field">Hashtags (space separated)<input type="text" value={f.hashtags} onChange={set("hashtags")} placeholder="dentalmarketing clinicgrowth" /></label>
            </div>
            {(f.format === "CAROUSEL" || f.format === "IMAGE" || f.format === "STORY") && (
              <label className="field" style={{ marginTop: 12 }}>{f.format === "CAROUSEL" ? "Slides" : "Text on the graphic"} — one per line: <span className="mono">Headline | body | bullet; bullet</span>
                <textarea rows={5} value={f.slides} onChange={set("slides")} />
              </label>
            )}
            {f.format === "REEL" && (
              <label className="field" style={{ marginTop: 12 }}>Storyboard — one scene per line: <span className="mono">seconds | visual | on-screen text | voiceover</span>
                <textarea rows={5} value={f.scenes} onChange={set("scenes")} />
              </label>
            )}
            <label className="field" style={{ marginTop: 12 }}>Creative direction<textarea value={f.creativeDirection} onChange={set("creativeDirection")} /></label>
            <div className="row" style={{ marginTop: 14 }}>
              <ActionButton className="btn primary" disabled={f.title.trim().length < 3} onRun={async () => {
                const slides = f.slides.trim() ? parseSlides(f.slides) : null;
                const scenes = f.scenes.trim() ? parseScenes(f.scenes) : [];
                const { item } = await api.post<{ item: Content }>("/content", {
                  title: f.title, pillar: f.pillar, format: f.format, audience: f.audience, hook: f.hook, caption: f.caption, cta: f.cta,
                  hashtags: f.hashtags.split(/\s+/).map((h) => h.replace(/^#/, "")).filter(Boolean),
                  slides: f.format === "REEL" ? null : slides,
                  storyboard: f.format === "REEL" && scenes.length ? { hook: f.hook || f.title, scenes } : null,
                  creativeDirection: f.creativeDirection,
                  suggestedPublishAt: f.when ? new Date(f.when).toISOString() : null,
                  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                });
                toast("ok", `Created ${item.code} — pending approval. Render or attach media next.`);
                setF({ ...blank, pillar: f.pillar });
                go(`#/approvals/${item.id}`);
              }}>Create (pending approval)</ActionButton>
            </div>
          </div>
        ) : <Banner kind="info">Your role is read-only.</Banner>}
        <div className="stack" style={{ gap: 16 }}>
          {canEdit(me) && (
            <div className="card">
              <div className="card-head"><h3>Import generated media</h3></div>
              <div className="small muted" style={{ marginBottom: 8 }}>Bring in a finished file (for example a Higgsfield video or Canva export) by its https URL, then attach it to a post from the post's Review tab.</div>
              <div className="row">
                <input type="url" style={{ flex: 1 }} value={importUrl} onChange={(e) => setImportUrl(e.target.value)} placeholder="https://…/video.mp4" />
                <select style={{ width: 130 }} value={importSource} onChange={(e) => setImportSource(e.target.value)}>{["higgsfield", "canva", "adobe", "import"].map((s) => <option key={s}>{s}</option>)}</select>
                <ActionButton className="btn" disabled={!importUrl.startsWith("https://")} onRun={async () => {
                  const r = await api.post<{ media: { id: string; mime: string } }>("/media/import", { url: importUrl, source: importSource });
                  await navigator.clipboard?.writeText(r.media.id).catch(() => undefined);
                  toast("ok", `Imported ${r.media.mime} — media ID ${r.media.id} (copied).`);
                  setImportUrl("");
                }}>Import</ActionButton>
              </div>
            </div>
          )}
          <div className="card">
            <div className="card-head"><h3>All content</h3>
              <select style={{ width: 140 }} value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">All formats</option>{["CAROUSEL", "REEL", "IMAGE", "STORY"].map((x) => <option key={x}>{x}</option>)}</select>
            </div>
            {list.error && <Banner kind="error">{list.error}</Banner>}
            {list.loading && !list.data ? <Loading rows={5} /> : list.data?.items.length === 0 ? <Empty title="No content yet">Create a post or run the Content Strategist.</Empty> : (
              <div className="stack" style={{ maxHeight: 620, overflow: "auto" }}>
                {list.data?.items.map((c) => (
                  <div key={c.id} className="list-item" onClick={() => go(`#/approvals/${c.id}`)}>
                    <Thumb item={c} />
                    <div className="stack" style={{ gap: 4, minWidth: 0 }}>
                      <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.title}</b>
                      <div className="small faint">{c.code} · {c.format} · {c.pillar} · {fmtDate(c.suggested_publish_at)}</div>
                      <div className="row" style={{ gap: 6 }}><Status value={c.approval_status} /><Status value={c.publish_status} /></div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
