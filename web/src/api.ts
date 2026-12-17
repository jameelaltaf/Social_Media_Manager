export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any) {
    super(message);
  }
}

async function call<T>(method: string, url: string, body?: unknown, isForm = false): Promise<T> {
  const res = await fetch(`/api${url}`, {
    method,
    credentials: "same-origin",
    headers: {
      "x-fd-client": "dashboard",
      ...(body !== undefined && !isForm ? { "Content-Type": "application/json" } : {}),
    },
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const e = data.error ?? {};
    throw new ApiError(res.status, e.code ?? "error", e.message ?? `Request failed (${res.status})`, e.details);
  }
  return data as T;
}

export const api = {
  get: <T,>(u: string) => call<T>("GET", u),
  post: <T,>(u: string, b?: unknown) => call<T>("POST", u, b ?? {}),
  patch: <T,>(u: string, b: unknown) => call<T>("PATCH", u, b),
  put: <T,>(u: string, b: unknown) => call<T>("PUT", u, b),
  del: <T,>(u: string) => call<T>("DELETE", u),
  upload: <T,>(u: string, f: FormData) => call<T>("POST", u, f, true),
};

export function describeError(e: unknown): string {
  if (e instanceof ApiError) {
    const d = e.details;
    const extra = Array.isArray(d?.problems) ? `: ${d.problems.join("; ")}` : Array.isArray(d?.missing) ? `: ${d.missing.join(", ")}` : Array.isArray(d) ? `: ${d.map((x: any) => `${x.path?.join(".")} ${x.message}`).join("; ")}` : "";
    return `${e.message}${extra}`;
  }
  return (e as Error)?.message ?? String(e);
}

export type Format = "IMAGE" | "CAROUSEL" | "REEL" | "STORY";
export interface MediaRow { position: number; role: string; media_asset_id: string; sha256: string; mime: string; width: number | null; height: number | null; duration_seconds: number | null; url: string; source: string }
export interface SafetyFlag { id: string; severity: "clinical" | "claim" | "warning"; message: string; match: string }
export interface Content {
  id: string; code: string; title: string; pillar: string; audience: string; format: Format; concept: string; hook: string;
  caption: string; cta: string; hashtags: string[]; creative_direction: string; notes: string;
  storyboard: { hook: string; scenes: { durationSeconds: number; visual: string; onScreenText: string; voiceover: string }[]; musicDirection: string; generationPrompts: string[] } | null;
  slides: { kind: string; headline: string; body: string; bullets: string[] }[] | null;
  suggested_publish_at: string | null; timezone: string;
  approval_status: "DRAFT" | "PENDING_APPROVAL" | "CHANGES_REQUESTED" | "APPROVED" | "REJECTED";
  publish_status: "NOT_SCHEDULED" | "SCHEDULED" | "PUBLISHING" | "PUBLISHED" | "FAILED";
  revision: number; content_hash: string; safety_flags: SafetyFlag[]; requires_clinical_review: boolean;
  clinical_review: { byName: string; at: string; content_hash: string; note: string } | null;
  published_media_id: string | null; permalink: string | null; published_at: string | null;
  ig_username: string | null; ig_user_id: string | null; media: MediaRow[]; publishCaption: string; publishProblems: string[];
  created_by: string; created_at: string; updated_at: string;
}
export interface Me { id: string; email: string; name: string; role: "owner" | "approver" | "editor" | "viewer"; clinicalReviewer: boolean }
export const canApprove = (m: Me | null) => m?.role === "owner" || m?.role === "approver";
export const canEdit = (m: Me | null) => m != null && m.role !== "viewer";

export const fmtDate = (s: string | null | undefined, tz?: string) =>
  s ? new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: tz }) : "—";
export const fmtNum = (n: unknown) => (n == null || n === "" || Number.isNaN(Number(n)) ? "—" : Number(n).toLocaleString());
export const pct = (n: number | null | undefined) => (n == null ? "—" : `${(n * 100).toFixed(1)}%`);
