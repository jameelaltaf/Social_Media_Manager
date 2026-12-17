import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { describeError } from "../api";

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await fn();
      if (n === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError(describeError(e));
    } finally {
      if (n === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

export function Banner({ kind, children }: { kind: "error" | "warn" | "info" | "ok"; children: ReactNode }) {
  const icon = { error: "!", warn: "⚠", info: "i", ok: "✓" }[kind];
  return (
    <div className={`banner ${kind}`} role={kind === "error" ? "alert" : "status"}>
      <span className="icon">{icon}</span>
      <div>{children}</div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <div className="small">{children}</div>}
    </div>
  );
}

export function Skeleton({ h = 18, w = "100%" }: { h?: number; w?: number | string }) {
  return <div className="skeleton" style={{ height: h, width: w }} />;
}

export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <div className="stack" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} h={i === 0 ? 26 : 16} w={i === 0 ? "40%" : `${90 - i * 12}%`} />
      ))}
    </div>
  );
}

export function Spinner() {
  return <span className="spinner" aria-label="Loading" />;
}

const statusClass: Record<string, string> = {
  PENDING_APPROVAL: "b-pending", APPROVED: "b-approved", CHANGES_REQUESTED: "b-changes", REJECTED: "b-rejected", DRAFT: "b-draft",
  NOT_SCHEDULED: "b-neutral", SCHEDULED: "b-scheduled", PUBLISHING: "b-running", PUBLISHED: "b-published", FAILED: "b-failed",
  RUNNING: "b-running", SUCCEEDED: "b-approved", UNKNOWN: "b-changes", STARTED: "b-running",
};
export function Status({ value }: { value: string }) {
  return <span className={`badge ${statusClass[value] ?? "b-neutral"}`}>{value.replace(/_/g, " ").toLowerCase()}</span>;
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="card stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card modal" role="dialog" aria-label={title}>
        <div className="card-head">
          <h2>{title}</h2>
          <button className="btn ghost sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

type ToastT = { kind: "error" | "ok" | "info" | "warn"; text: string } | null;
let pushToast: (t: ToastT) => void = () => undefined;
export function toast(kind: "error" | "ok" | "info" | "warn", text: string) {
  pushToast({ kind, text });
}
export function Toaster() {
  const [t, setT] = useState<ToastT>(null);
  useEffect(() => {
    pushToast = (x) => {
      setT(x);
      if (x && x.kind !== "error") setTimeout(() => setT((cur) => (cur === x ? null : cur)), 5000);
    };
  }, []);
  if (!t) return null;
  return (
    <div className="toast" onClick={() => setT(null)}>
      <Banner kind={t.kind}>{t.text}</Banner>
    </div>
  );
}

/** Button that runs an async action, shows a spinner and reports errors as a toast. */
export function ActionButton({
  onRun, children, className = "btn", disabled, title, confirm,
}: { onRun: () => Promise<unknown>; children: ReactNode; className?: string; disabled?: boolean; title?: string; confirm?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={className}
      disabled={disabled || busy}
      title={title}
      onClick={async () => {
        if (confirm && !window.confirm(confirm)) return;
        setBusy(true);
        try {
          await onRun();
        } catch (e) {
          toast("error", describeError(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}
