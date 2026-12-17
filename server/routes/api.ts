import { Router, type Request } from "express";
import multer from "multer";
import { z } from "zod";
import { config } from "../config.js";
import { db } from "../db/pool.js";
import { requireActor, requireCap, SESSION_COOKIE } from "../auth/middleware.js";
import { createApiToken, createUser, login, logout, publicUser } from "../auth/users.js";
import { hashPassword } from "../auth/passwords.js";
import { actorRef, type Actor } from "../lib/actor.js";
import { badRequest, notFound } from "../lib/errors.js";
import { audit, auditTrail } from "../services/audit.js";
import { approvalHistory, clinicalReview, decide } from "../services/approval.js";
import { contentInputSchema, contentPatchSchema, createContent, getContent, listContent, publishCaption, publishProblems, updateContent, PILLARS } from "../services/content.js";
import { getMedia, importMediaFromUrl, publicUrl, storeMedia } from "../services/media.js";
import { publishAttempts, reconcileAttempt, retryPublish } from "../services/publisher.js";
import { mediaPerformance, overview, syncAccountInsights, syncMediaInsights, verifyAccount } from "../services/insights.js";
import { allSettings, setSetting } from "../services/settings.js";
import { AGENTS, recordExternalRun, type AgentKey } from "../services/agents/runner.js";
import { competitorResearch, monthlyStrategy, produceContent, weeklyCalendar, weeklyReport } from "../services/agents/department.js";
import { renderCreative } from "../services/agents/production.js";
import { aiConfigured } from "../services/ai/claude.js";
import { buildReport } from "../services/reports.js";
import { getBrand } from "../services/render/brand.js";

export const api = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 300 * 1024 * 1024 } });

// ---------------- Auth ----------------
const attempts = new Map<string, { n: number; until: number }>();
api.post("/auth/login", async (req, res) => {
  const ip = req.ip ?? "unknown";
  const a = attempts.get(ip);
  if (a && a.n >= 8 && a.until > Date.now()) throw badRequest("Too many attempts. Try again in a few minutes.");
  const { email, password } = z.object({ email: z.string(), password: z.string() }).parse(req.body);
  const result = await login(email, password);
  if (!result) {
    attempts.set(ip, { n: (a && a.until > Date.now() ? a.n : 0) + 1, until: Date.now() + 10 * 60_000 });
    throw badRequest("Invalid email or password");
  }
  attempts.delete(ip);
  res.cookie(SESSION_COOKIE, result.token, {
    httpOnly: true, sameSite: "strict", secure: config().NODE_ENV === "production", maxAge: 7 * 86400_000, path: "/",
  });
  await audit({ type: "user", id: result.user.id, label: result.user.name, role: result.user.role, clinicalReviewer: result.user.clinicalReviewer }, "auth.login", "user", result.user.id);
  res.json({ user: result.user });
});
api.post("/auth/logout", async (req, res) => {
  const t = req.cookies?.[SESSION_COOKIE];
  if (t) await logout(t);
  res.clearCookie(SESSION_COOKIE, { path: "/" });
  res.json({ ok: true });
});
api.get("/auth/me", async (req, res) => {
  const a = requireActor(req);
  if (a.type !== "user") return res.json({ actor: a });
  const u = (await db().query(`select * from users where id=$1`, [a.id])).rows[0];
  res.json({ user: publicUser(u) });
});

// Everything below requires authentication.
api.use((req, _res, next) => {
  requireActor(req);
  next();
});

// ---------------- Status ----------------
api.get("/status", async (_req, res) => {
  const c = config();
  const acct = (await db().query(`select ig_user_id, username, last_verified_at from ig_accounts order by is_default desc limit 1`)).rows[0] ?? null;
  const brand = await getBrand();
  res.json({
    instagram: {
      configured: Boolean(c.META_ACCESS_TOKEN && c.IG_USER_ID),
      graphHost: c.META_GRAPH_HOST,
      graphVersion: c.META_GRAPH_VERSION,
      igUserId: c.IG_USER_ID || null,
      expectedUsername: c.IG_USERNAME || null,
      account: acct,
    },
    ai: { configured: aiConfigured(), model: c.ANTHROPIC_MODEL },
    scheduler: { enabled: c.SCHEDULER_ENABLED, timezone: c.APP_TIMEZONE },
    publicBaseUrl: c.PUBLIC_BASE_URL,
    mediaPubliclyReachable: c.PUBLIC_BASE_URL.startsWith("https://"),
    brandProvisional: brand.provisional,
    pillars: PILLARS,
  });
});

// ---------------- Content ----------------
function withComputed(item: Awaited<ReturnType<typeof getContent>>) {
  return {
    ...item,
    publishCaption: publishCaption(item),
    publishProblems: publishProblems(item),
    media: item.media.map((m) => ({ ...m, url: publicUrl(m) })),
  };
}
api.get("/content", async (req, res) => {
  const q = req.query as Record<string, string | undefined>;
  const items = await listContent({ from: q.from, to: q.to, status: q.status, format: q.format });
  res.json({ items: items.map(withComputed) });
});
api.post("/content", async (req, res) => {
  const actor = requireCap(req, "edit_content");
  const item = await createContent(contentInputSchema.parse(req.body), actor);
  res.status(201).json({ item: withComputed(item) });
});
api.get("/content/:id", async (req, res) => {
  const item = await getContent(String(req.params.id));
  const revisions = (await db().query(`select revision, content_hash, created_by, created_at from content_revisions where content_id=$1 order by revision desc`, [item.id])).rows;
  res.json({
    item: withComputed(item),
    approvals: await approvalHistory(item.id),
    attempts: await publishAttempts(item.id),
    revisions,
    audit: await auditTrail("content", item.id),
  });
});
api.get("/content/:id/revisions/:rev", async (req, res) => {
  const r = await db().query(`select * from content_revisions where content_id=$1 and revision=$2`, [req.params.id, Number(req.params.rev)]);
  if (!r.rows[0]) throw notFound();
  res.json({ revision: r.rows[0] });
});
api.patch("/content/:id", async (req, res) => {
  const actor = requireCap(req, "edit_content");
  const item = await updateContent(String(req.params.id), contentPatchSchema.parse(req.body), actor);
  res.json({ item: withComputed(item) });
});
api.post("/content/:id/render", async (req, res) => {
  const actor = requireCap(req, "edit_content");
  const { audioMediaId } = z.object({ audioMediaId: z.string().uuid().optional() }).parse(req.body ?? {});
  await renderCreative(actor, String(req.params.id), { audioMediaId });
  res.json({ item: withComputed(await getContent(String(req.params.id))) });
});
api.post("/content/:id/produce", async (req, res) => {
  const actor = requireCap(req, "run_agents");
  const { direction } = z.object({ direction: z.string().max(2000).default("") }).parse(req.body ?? {});
  const result = await produceContent(actor, "manual", String(req.params.id), direction);
  res.json({ result, item: withComputed(await getContent(String(req.params.id))) });
});
api.post("/content/:id/decision", async (req, res) => {
  const actor = requireActor(req);
  const result = await decide(String(req.params.id), req.body, actor);
  res.json({ result, item: withComputed(await getContent(String(req.params.id))) });
});
api.post("/content/:id/clinical-review", async (req, res) => {
  const actor = requireActor(req);
  const body = z.object({ expectedHash: z.string().length(64), note: z.string().max(2000).default("") }).parse(req.body);
  const review = await clinicalReview(String(req.params.id), body, actor);
  res.json({ review });
});
api.post("/content/:id/retry-publish", async (req, res) => {
  const actor = requireCap(req, "publish");
  const result = await retryPublish(String(req.params.id), actor);
  res.json({ result, item: withComputed(await getContent(String(req.params.id))) });
});
api.post("/publish-attempts/:id/reconcile", async (req, res) => {
  res.json(await reconcileAttempt(String(req.params.id), requireActor(req)));
});

// ---------------- Media ----------------
const sourceSchema = z.enum(["upload", "import", "higgsfield", "canva", "adobe"]);
api.post("/media", upload.single("file"), async (req, res) => {
  const actor = requireCap(req, "edit_content");
  if (!req.file) throw badRequest("No file uploaded (field name: file)");
  const source = sourceSchema.parse(req.body?.source ?? "upload");
  const m = await storeMedia({ data: req.file.buffer, mime: req.file.mimetype, source, prompt: req.body?.prompt }, actor);
  res.status(201).json({ media: { ...m, url: publicUrl(m) } });
});
api.post("/media/import", async (req, res) => {
  const actor = requireCap(req, "edit_content");
  const b = z.object({ url: z.string().url(), source: sourceSchema.default("import"), prompt: z.string().optional() }).parse(req.body);
  const m = await importMediaFromUrl(b.url, b.source, actor, b.prompt);
  res.status(201).json({ media: { ...m, url: publicUrl(m) } });
});
api.get("/media/:id", async (req, res) => {
  const m = await getMedia(String(req.params.id));
  res.json({ media: { ...m, url: publicUrl(m) } });
});

// ---------------- Agents ----------------
api.get("/agents", async (_req, res) => {
  const runs = (await db().query(
    `select distinct on (agent) agent, id, task, status, trigger, started_at, finished_at, error from agent_runs order by agent, started_at desc`,
  )).rows;
  const running = (await db().query(`select agent, count(*)::int as n from agent_runs where status='RUNNING' group by agent`)).rows;
  res.json({
    aiConfigured: aiConfigured(),
    agents: Object.entries(AGENTS).map(([key, v]) => ({
      key, ...v, lastRun: runs.find((r) => r.agent === key) ?? null, running: running.find((r) => r.agent === key)?.n ?? 0,
    })),
  });
});
api.get("/agents/runs", async (req, res) => {
  const agent = req.query.agent as string | undefined;
  const r = await db().query(
    `select id, agent, task, trigger, status, error, started_by, started_at, finished_at, output from agent_runs
     where ($1::text is null or agent=$1) order by started_at desc limit 100`,
    [agent ?? null],
  );
  res.json({ runs: r.rows });
});
api.get("/agents/runs/:id", async (req, res) => {
  const run = (await db().query(`select * from agent_runs where id=$1`, [req.params.id])).rows[0];
  if (!run) throw notFound();
  const logs = (await db().query(`select * from agent_logs where run_id=$1 order by id`, [run.id])).rows;
  res.json({ run, logs });
});
/** Agent tasks take minutes; they run in the background and are tracked as agent runs. */
api.post("/agents/:agent/run", async (req, res) => {
  const actor = requireCap(req, "run_agents");
  const agent = req.params.agent as AgentKey;
  const body = (req.body ?? {}) as Record<string, any>;
  const jobs: Partial<Record<AgentKey, () => Promise<unknown>>> = {
    competitor_researcher: () => competitorResearch(actor, "manual", body.focus ?? ""),
    growth_strategist: () => monthlyStrategy(actor, "manual", body.monthStart),
    content_strategist: () => weeklyCalendar(actor, "manual", body.weekStart),
    analytics_specialist: () => weeklyReport(actor, "manual", body.period === "month" ? "month" : "week"),
    copywriter: () => produceContent(actor, "manual", z.string().uuid().parse(body.contentId), body.direction ?? ""),
    creative_director: () => produceContent(actor, "manual", z.string().uuid().parse(body.contentId), body.direction ?? ""),
  };
  const job = jobs[agent];
  if (!job) throw notFound("Unknown agent");
  if (!aiConfigured()) throw badRequest("Server-side AI is not configured (ANTHROPIC_API_KEY). Run this agent from Claude Code instead.");
  job().catch((e) => console.error(`[agent:${agent}] ${(e as Error).message}`));
  res.status(202).json({ started: true, agent });
});
api.post("/agents/runs/external", async (req, res) => {
  const actor = requireCap(req, "run_agents");
  const b = z.object({
    agent: z.enum(Object.keys(AGENTS) as [AgentKey, ...AgentKey[]]),
    task: z.string().min(3),
    status: z.enum(["SUCCEEDED", "FAILED"]),
    output: z.unknown().optional(),
    error: z.string().optional(),
    logs: z.array(z.object({ level: z.enum(["info", "warn", "error"]).optional(), message: z.string() })).optional(),
  }).parse(req.body);
  res.status(201).json(await recordExternalRun(actor, b));
});

// ---------------- Research ----------------
api.get("/research/competitors", async (_req, res) => {
  const r = await db().query(
    `select c.*, (select count(*)::int from research_notes n where n.competitor_id=c.id) as note_count from competitors c order by updated_at desc`,
  );
  res.json({ competitors: r.rows });
});
const competitorSchema = z.object({
  name: z.string().min(2), instagramHandle: z.string().nullish(), website: z.string().url().nullish(), market: z.string().nullish(),
  positioning: z.string().default(""), notes: z.string().default(""), sources: z.array(z.string().url()).default([]),
});
api.post("/research/competitors", async (req, res) => {
  const actor = requireCap(req, "edit_content");
  const c = competitorSchema.parse(req.body);
  const r = await db().query(
    `insert into competitors(name, instagram_handle, website, market, positioning, notes, sources, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (name) do update set instagram_handle=excluded.instagram_handle, website=excluded.website, market=excluded.market,
       positioning=excluded.positioning, notes=excluded.notes, sources=excluded.sources, updated_at=now() returning *`,
    [c.name, c.instagramHandle ?? null, c.website ?? null, c.market ?? null, c.positioning, c.notes, c.sources, actorRef(actor)],
  );
  await audit(actor, "research.competitor_saved", "competitor", r.rows[0].id, { name: c.name });
  res.status(201).json({ competitor: r.rows[0] });
});
api.get("/research/notes", async (req, res) => {
  const r = await db().query(
    `select n.*, c.name as competitor_name from research_notes n left join competitors c on c.id=n.competitor_id
     where ($1::text is null or n.kind=$1) and ($2::uuid is null or n.competitor_id=$2) order by n.created_at desc limit 300`,
    [req.query.kind ?? null, req.query.competitorId ?? null],
  );
  res.json({ notes: r.rows });
});
api.post("/research/notes", async (req, res) => {
  const actor = requireCap(req, "edit_content");
  const n = z.object({
    kind: z.enum(["trend", "observation", "opportunity", "pain_point", "competitor_content"]),
    competitorId: z.string().uuid().nullish(), title: z.string().min(3), body: z.string().min(3),
    sources: z.array(z.string().url()).min(1, "Research notes must cite at least one source URL"),
  }).parse(req.body);
  const r = await db().query(
    `insert into research_notes(kind, competitor_id, title, body, sources, created_by) values ($1,$2,$3,$4,$5,$6) returning *`,
    [n.kind, n.competitorId ?? null, n.title, n.body, n.sources, actorRef(actor)],
  );
  res.status(201).json({ note: r.rows[0] });
});
api.get("/strategies", async (_req, res) => {
  res.json({ strategies: (await db().query(`select * from strategies order by created_at desc limit 50`)).rows });
});

// ---------------- Analytics ----------------
api.get("/analytics/overview", async (_req, res) => res.json(await overview()));
api.get("/analytics/media", async (req, res) => {
  res.json({ media: await mediaPerformance(req.query.since as string | undefined, req.query.until as string | undefined) });
});
api.post("/analytics/sync", async (req, res) => {
  const actor = requireCap(req, "run_agents");
  const account = await verifyAccount(actor);
  const snapshot = await syncAccountInsights(actor);
  const media = await syncMediaInsights(actor);
  res.json({ account: account.profile, snapshot, mediaSnapshots: media.length });
});
api.get("/instagram/account", async (req, res) => {
  const { profile } = await verifyAccount(requireActor(req));
  res.json({ profile });
});
api.get("/reports", async (_req, res) => {
  res.json({ reports: (await db().query(`select * from reports order by created_at desc limit 30`)).rows });
});
api.post("/reports", async (req, res) => {
  requireCap(req, "run_agents");
  const period = req.body?.period === "month" ? "month" : "week";
  res.status(201).json({ report: await buildReport(period) });
});

// ---------------- Settings, users, tokens, audit ----------------
api.get("/settings", async (_req, res) => res.json({ settings: await allSettings() }));
api.put("/settings/:key", async (req, res) => {
  const actor = requireCap(req, "manage_settings");
  res.json({ value: await setSetting(String(req.params.key), req.body, actor) });
});
api.get("/users", async (req, res) => {
  requireCap(req, "manage_users");
  res.json({ users: (await db().query(`select * from users order by created_at`)).rows.map(publicUser) });
});
api.post("/users", async (req, res) => {
  const actor = requireCap(req, "manage_users");
  const b = z.object({
    email: z.string().email(), name: z.string().min(1), password: z.string().min(10),
    role: z.enum(["owner", "approver", "editor", "viewer"]), clinicalReviewer: z.boolean().default(false),
  }).parse(req.body);
  const u = await createUser(b);
  await audit(actor, "user.created", "user", u.id, { email: u.email, role: u.role, clinicalReviewer: u.clinical_reviewer });
  res.status(201).json({ user: publicUser(u) });
});
api.patch("/users/:id", async (req, res) => {
  const actor = requireCap(req, "manage_users");
  const b = z.object({
    role: z.enum(["owner", "approver", "editor", "viewer"]).optional(), clinicalReviewer: z.boolean().optional(),
    active: z.boolean().optional(), password: z.string().min(10).optional(),
  }).parse(req.body);
  if (req.params.id === actor.id && (b.active === false || (b.role && b.role !== "owner"))) throw badRequest("You cannot demote or deactivate yourself");
  const u = (await db().query(
    `update users set role=coalesce($2,role), clinical_reviewer=coalesce($3,clinical_reviewer), active=coalesce($4,active),
       password_hash=coalesce($5,password_hash) where id=$1 returning *`,
    [req.params.id, b.role ?? null, b.clinicalReviewer ?? null, b.active ?? null, b.password ? await hashPassword(b.password) : null],
  )).rows[0];
  if (!u) throw notFound();
  if (b.active === false || b.password) await db().query(`update sessions set revoked_at=now() where user_id=$1 and revoked_at is null`, [u.id]);
  await audit(actor, "user.updated", "user", u.id, { ...b, password: b.password ? "[changed]" : undefined });
  res.json({ user: publicUser(u) });
});
api.get("/tokens", async (req, res) => {
  requireCap(req, "manage_users");
  res.json({ tokens: (await db().query(`select id, name, created_at, last_used_at, revoked_at from api_tokens order by created_at desc`)).rows });
});
api.post("/tokens", async (req, res) => {
  const actor = requireCap(req, "manage_users");
  const { name } = z.object({ name: z.string().min(2).max(60) }).parse(req.body);
  const t = await createApiToken(name, actor.id);
  await audit(actor, "token.created", "api_token", t.id, { name });
  res.status(201).json({ token: t }); // shown once; only the hash is stored
});
api.delete("/tokens/:id", async (req, res) => {
  const actor = requireCap(req, "manage_users");
  await db().query(`update api_tokens set revoked_at=now() where id=$1`, [req.params.id]);
  await audit(actor, "token.revoked", "api_token", String(req.params.id));
  res.json({ ok: true });
});
api.get("/audit", async (req: Request, res) => {
  const r = await db().query(
    `select * from audit_log where ($1::text is null or entity_type=$1) and ($2::text is null or entity_id=$2) order by id desc limit 300`,
    [req.query.entityType ?? null, req.query.entityId ?? null],
  );
  res.json({ events: r.rows });
});
export type { Actor };
