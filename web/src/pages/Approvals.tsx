import { useState } from "react";
import { api, fmtDate, type Content } from "../api";
import { ContentDetail } from "../components/ContentDetail";
import { Thumb } from "../components/Preview";
import { Banner, Empty, Loading, Status, useAsync } from "../components/ui";

const FILTERS = [
  ["PENDING_APPROVAL", "Pending"], ["CHANGES_REQUESTED", "Changes requested"], ["APPROVED", "Approved"], ["DRAFT", "Drafts"], ["REJECTED", "Rejected"], ["", "All"],
] as const;

export function Approvals({ id, go }: { id?: string; go: (h: string) => void }) {
  const [filter, setFilter] = useState<string>("PENDING_APPROVAL");
  const list = useAsync(() => api.get<{ items: Content[] }>(`/content${filter ? `?status=${filter}` : ""}`), [filter]);
  return (
    <>
      <div className="page-head">
        <div><h1>Approval Center</h1><p>Nothing is published without an explicit approval of the exact caption, media and account shown here.</p></div>
        <div className="tabs">{FILTERS.map(([v, l]) => <button key={v} className={filter === v ? "on" : ""} onClick={() => setFilter(v)}>{l}</button>)}</div>
      </div>
      <div className="split">
        <div className="card" style={{ padding: 8, maxHeight: "calc(100vh - 160px)", overflow: "auto" }}>
          {list.error && <Banner kind="error">{list.error}</Banner>}
          {list.loading && !list.data ? <div style={{ padding: 10 }}><Loading rows={5} /></div> : list.data?.items.length === 0 ? (
            <Empty title="Nothing here">{filter === "PENDING_APPROVAL" ? "No content waiting for approval." : "No items with this status."}</Empty>
          ) : list.data?.items.map((c) => (
            <div key={c.id} className={`list-item ${c.id === id ? "active" : ""}`} onClick={() => go(`#/approvals/${c.id}`)}>
              <Thumb item={c} />
              <div className="stack" style={{ gap: 4, minWidth: 0 }}>
                <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.title}</b>
                <div className="small faint">{c.code} · {c.format} · {fmtDate(c.suggested_publish_at)}</div>
                <div className="row" style={{ gap: 6 }}>
                  <Status value={c.approval_status} />
                  {c.publish_status !== "NOT_SCHEDULED" && <Status value={c.publish_status} />}
                  {c.requires_clinical_review && <span className="badge b-rejected">clinical</span>}
                  {c.safety_flags.length > 0 && <span className="chip">{c.safety_flags.length} flag{c.safety_flags.length > 1 ? "s" : ""}</span>}
                </div>
              </div>
            </div>
          ))}
        </div>
        <div>{id ? <ContentDetail key={id} id={id} onChanged={list.reload} /> : <Empty title="Select an item">Choose content on the left to preview and decide.</Empty>}</div>
      </div>
    </>
  );
}
