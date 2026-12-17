import { db } from "../server/db/pool.js";
import { migrate } from "../server/db/migrate.js";
import { createUser } from "../server/auth/users.js";
import type { Actor } from "../server/lib/actor.js";
import { InstagramGraph, setGraphForTests } from "../server/services/instagram/graph.js";
import { pollSettings } from "../server/services/publisher.js";
import { renderSlides } from "../server/services/render/slides.js";
import { brandSchema } from "../server/services/render/brand.js";
import { storeMedia } from "../server/services/media.js";
import { createContent } from "../server/services/content.js";

export async function resetDb() {
  await db().query(`drop schema public cascade; create schema public;`);
  await migrate(() => undefined);
  pollSettings.intervalMs = 1;
  pollSettings.maxWaitMs = 2000;
}

export async function makeUsers() {
  const mk = async (role: any, clinical = false) => {
    const u = await createUser({ email: `${role}${clinical ? "-c" : ""}@test.dev`, name: role, password: "password-123456", role, clinicalReviewer: clinical });
    return { type: "user", id: u.id, label: role, role, clinicalReviewer: clinical } as Actor;
  };
  return { owner: await mk("owner"), approver: await mk("approver"), editor: await mk("editor"), clinician: await mk("viewer", true) };
}

export async function makeAccount() {
  await db().query(`insert into ig_accounts(ig_user_id, username, is_default) values ('17841423846852472','firasdigital_dental',true)`);
}

export type Call = { method: string; path: string; params: Record<string, string> };
export interface FakeMeta {
  calls: Call[];
  failOn?: { path: RegExp; status: number; body?: unknown; method?: string };
  containerStatus?: string;
  insightsAllowed?: Set<string>;
}

/** Fake HTTP layer for Meta's Graph API used only in tests. */
export function installFakeMeta(): FakeMeta {
  const state: FakeMeta = { calls: [] };
  let n = 1000;
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const p = u.pathname.replace(/^\/v[\d.]+\//, "");
    const params: Record<string, string> = Object.fromEntries(
      init?.method === "POST" ? new URLSearchParams(String(init.body)) : u.searchParams,
    );
    const method = init?.method ?? "GET";
    state.calls.push({ method, path: p, params });
    const auth = (init?.headers as any)?.Authorization;
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (auth !== "Bearer test-meta-token-should-never-leak") return json(401, { error: { message: "bad token", code: 190 } });
    if (state.failOn && state.failOn.path.test(p) && (!state.failOn.method || state.failOn.method === method)) {
      return json(state.failOn.status, state.failOn.body ?? { error: { message: "Simulated Meta error", code: 9004, error_subcode: 2207052 } });
    }
    if (method === "POST" && p.endsWith("/media")) return json(200, { id: `c${n++}` });
    if (method === "POST" && p.endsWith("/media_publish")) return json(200, { id: `1790000000${n++}` });
    if (method === "GET" && /^c\d+$/.test(p)) return json(200, { id: p, status_code: state.containerStatus ?? "FINISHED" });
    if (method === "GET" && p.endsWith("/insights")) {
      const metrics = params.metric.split(",");
      const allowed = state.insightsAllowed ?? new Set(["reach", "likes", "comments", "total_interactions"]);
      if (metrics.some((m) => !allowed.has(m))) return json(400, { error: { message: `(#100) metric ${metrics.find((m) => !allowed.has(m))} not supported`, code: 100 } });
      return json(200, { data: metrics.map((m, i) => ({ name: m, period: "day", total_value: { value: 100 + i } })) });
    }
    if (method === "GET" && p.endsWith("/media")) {
      return json(200, { data: [{ id: "1790000000999", caption: "hello", media_type: "IMAGE", media_product_type: "FEED", permalink: "https://www.instagram.com/p/x/", timestamp: new Date().toISOString(), like_count: 5, comments_count: 1 }] });
    }
    if (method === "GET" && /^1790/.test(p)) return json(200, { id: p, permalink: `https://www.instagram.com/p/${p}/` });
    if (method === "GET" && /^\d+$/.test(p)) {
      return json(200, { id: p, username: "firasdigital_dental", followers_count: 1234, follows_count: 10, media_count: 3 });
    }
    return json(404, { error: { message: `unhandled ${method} ${p}`, code: 100 } });
  };
  setGraphForTests(new InstagramGraph({ fetchImpl: fetchImpl as any, token: "test-meta-token-should-never-leak" }));
  return state;
}

export async function makeImagePost(actor: Actor, overrides: Record<string, unknown> = {}) {
  const [jpg] = await renderSlides(brandSchema.parse({}), [{ kind: "cover", headline: "Test headline" }]);
  const m = await storeMedia({ data: jpg, mime: "image/jpeg", source: "render" }, actor);
  return createContent({
    title: "Why clinic websites lose enquiries",
    pillar: "Lead Generation and Conversion",
    format: "IMAGE",
    caption: "Most clinic websites make booking harder than it needs to be.",
    hashtags: ["dentalmarketing", "clinicgrowth"],
    media: [{ mediaId: m.id, role: "image" }],
    ...overrides,
  } as any, actor);
}
