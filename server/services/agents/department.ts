import { z } from "zod";
import { db } from "../../db/pool.js";
import type { Actor } from "../../lib/actor.js";
import { actorRef } from "../../lib/actor.js";
import { badRequest } from "../../lib/errors.js";
import { addDays, mondayOf, zonedToUtc } from "../../lib/time.js";
import { structured } from "../ai/claude.js";
import { createContent, getContent, PILLARS, slideSchema, storyboardSchema, updateContent, FORMATS } from "../content.js";
import { getBrand } from "../render/brand.js";
import { getSetting } from "../settings.js";
import { renderCreative } from "./production.js";
import { runAgent } from "./runner.js";
import { buildReport } from "../reports.js";

type Trigger = "manual" | "scheduled" | "claude_code";
const url = z.string().url();

// ---------------- Competitor Researcher ----------------
const researchSchema = z.object({
  competitors: z.array(z.object({
    name: z.string(), instagramHandle: z.string().nullable(), website: z.string().nullable(), market: z.string().nullable(),
    positioning: z.string(), notes: z.string(), sources: z.array(url),
  })),
  observations: z.array(z.object({ competitorName: z.string().nullable(), title: z.string(), body: z.string(), sources: z.array(url) })),
  trends: z.array(z.object({ title: z.string(), body: z.string(), sources: z.array(url) })),
  painPoints: z.array(z.object({ title: z.string(), body: z.string(), sources: z.array(url) })),
  opportunities: z.array(z.object({ title: z.string(), body: z.string(), sources: z.array(url) })),
});

export async function competitorResearch(actor: Actor, trigger: Trigger, focus = "") {
  return runAgent("competitor_researcher", "Research industry trends and competitors", trigger, actor, { focus }, async ({ runId, log }) => {
    const brand = await getBrand();
    await log("Searching the web for dental & aesthetics marketing agencies, content and trends");
    const { data } = await structured(brand, researchSchema, `Research task (${new Date().toISOString().slice(0, 10)}).
Use web search to research:
1. Marketing agencies that specialise in dental and/or aesthetics clinics in Canada, the US, the UK, the UAE and Australia: who they are, how they position themselves, and what themes their public content and websites focus on.
2. Current conversations and trends relevant to clinic owners' marketing (patient acquisition, Meta/Google ads for clinics, reputation, AI search, regulations on healthcare advertising).
3. Pain points clinic owners discuss publicly about marketing and growth.
4. Content gaps and opportunities for an Instagram page aimed at clinic owners.
${focus ? `Extra focus: ${focus}\n` : ""}
Rules: report only what you found in search results, and attach the URL(s) you relied on to every item. Do not estimate follower counts, engagement or ad spend; you have no access to private analytics. Leave a field null when you did not find it. Aim for 5–10 competitors and 3–8 items in each other list.`,
      { webSearch: true, maxSearches: 12, effort: "high" });

    const withSources = <T extends { sources: string[] }>(xs: T[]) => xs.filter((x) => x.sources.length > 0);
    const dropped = ["competitors", "observations", "trends", "painPoints", "opportunities"].reduce(
      (n, k) => n + (data as any)[k].length - withSources((data as any)[k]).length, 0);
    if (dropped) await log(`Discarded ${dropped} item(s) that had no source URL`, undefined, "warn");

    const ids: Record<string, string> = {};
    for (const c of withSources(data.competitors)) {
      const r = await db().query(
        `insert into competitors(name, instagram_handle, website, market, positioning, notes, sources, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8)
         on conflict (name) do update set instagram_handle=coalesce(excluded.instagram_handle, competitors.instagram_handle),
           website=coalesce(excluded.website, competitors.website), market=coalesce(excluded.market, competitors.market),
           positioning=excluded.positioning, notes=excluded.notes,
           sources=(select array_agg(distinct s) from unnest(competitors.sources || excluded.sources) s), updated_at=now()
         returning id`,
        [c.name, c.instagramHandle, c.website, c.market, c.positioning, c.notes, c.sources, actorRef(actor)],
      );
      ids[c.name] = r.rows[0].id;
    }
    const note = async (kind: string, x: { title: string; body: string; sources: string[] }, competitorId: string | null = null) =>
      db().query(`insert into research_notes(kind, competitor_id, title, body, sources, run_id, created_by) values ($1,$2,$3,$4,$5,$6,$7)`,
        [kind, competitorId, x.title, x.body, x.sources, runId, actorRef(actor)]);
    for (const o of withSources(data.observations)) await note("competitor_content", o, o.competitorName ? ids[o.competitorName] ?? null : null);
    for (const t of withSources(data.trends)) await note("trend", t);
    for (const p of withSources(data.painPoints)) await note("pain_point", p);
    for (const o of withSources(data.opportunities)) await note("opportunity", o);
    const summary = {
      competitors: Object.keys(ids).length,
      notes: withSources(data.observations).length + withSources(data.trends).length + withSources(data.painPoints).length + withSources(data.opportunities).length,
    };
    await log("Research saved", summary);
    return summary;
  });
}

async function researchDigest(days = 30) {
  const r = await db().query(
    `select kind, title, body from research_notes where created_at > now() - ($1 || ' days')::interval order by created_at desc limit 40`,
    [String(days)],
  );
  return r.rows.map((n) => `- [${n.kind}] ${n.title}: ${n.body}`).join("\n") || "(no research notes yet)";
}

async function performanceDigest() {
  const rep = (await db().query(`select body from reports order by created_at desc limit 1`)).rows[0]?.body;
  if (!rep) return "(no performance report yet — no published content with insights)";
  return JSON.stringify({ byFormat: rep.byFormat, byPillar: rep.byPillar, best: rep.best?.map((b: any) => b.title ?? b.caption), recommendations: rep.recommendations }).slice(0, 6000);
}

// ---------------- Growth Strategist ----------------
const strategySchema = z.object({
  title: z.string(),
  summary: z.string(),
  objectives: z.array(z.string()),
  pillarFocus: z.array(z.object({ pillar: z.enum(PILLARS), why: z.string(), sharePercent: z.number() })),
  audienceSegments: z.array(z.object({ segment: z.string(), painPoints: z.array(z.string()), contentAngles: z.array(z.string()) })),
  enquiryOpportunities: z.array(z.string()),
  formatMix: z.object({ reelsPerWeek: z.number(), carouselsPerWeek: z.number(), staticsPerWeek: z.number(), storiesPerDay: z.number(), reasoning: z.string() }),
  kpis: z.array(z.object({ metric: z.string(), direction: z.string(), note: z.string() })),
  risks: z.array(z.string()),
});

export async function monthlyStrategy(actor: Actor, trigger: Trigger, monthStart?: string) {
  const month = monthStart ?? new Date().toISOString().slice(0, 7) + "-01";
  return runAgent("growth_strategist", `Monthly growth strategy ${month.slice(0, 7)}`, trigger, actor, { month }, async ({ log }) => {
    const brand = await getBrand();
    const targets = await getSetting("content_targets");
    await log("Building strategy from research notes and the latest performance report");
    const { data } = await structured(brand, strategySchema, `Create the Instagram growth strategy for the month starting ${month}.
Current weekly targets (adjust if evidence supports it): ${JSON.stringify(targets)}.
Recent research (each item came from cited sources):
${await researchDigest(45)}
Latest performance summary (real Instagram insights only):
${await performanceDigest()}
KPIs: name the metric and desired direction; do not invent baselines or numeric targets that are not derivable from the data above.`, { effort: "high" });
    const r = await db().query(
      `insert into strategies(period_type, period_start, title, body, created_by) values ('month',$1,$2,$3,$4) returning id`,
      [month, data.title, JSON.stringify(data), actorRef(actor)],
    );
    return { strategyId: r.rows[0].id, title: data.title };
  });
}

// ---------------- Content Strategist ----------------
const weekSchema = z.object({
  theme: z.string(),
  rationale: z.string(),
  posts: z.array(z.object({
    title: z.string(), pillar: z.enum(PILLARS), format: z.enum(["IMAGE", "CAROUSEL", "REEL"]), audience: z.string(),
    concept: z.string(), hook: z.string(), dayOffset: z.number().int().min(0).max(6), time: z.string().regex(/^\d{2}:\d{2}$/), rationale: z.string(),
  })),
  stories: z.array(z.object({ dayOffset: z.number().int().min(0).max(6), title: z.string(), concept: z.string(), pillar: z.enum(PILLARS) })),
});

export async function weeklyCalendar(actor: Actor, trigger: Trigger, weekStart?: string) {
  const posting = await getSetting("posting");
  const start = weekStart ?? addDays(mondayOf(new Date(), posting.timezone), 7);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) throw badRequest("weekStart must be YYYY-MM-DD");
  return runAgent("content_strategist", `Weekly content calendar from ${start}`, trigger, actor, { weekStart: start }, async ({ log }) => {
    const brand = await getBrand();
    const targets = await getSetting("content_targets");
    const prefs = await getSetting("content_preferences");
    const strategy = (await db().query(`select id, body from strategies where period_type='month' order by period_start desc, created_at desc limit 1`)).rows[0];
    const recent = (await db().query(`select title, pillar, format from content_items order by created_at desc limit 30`)).rows;
    const { data } = await structured(brand, weekSchema, `Plan the Instagram content calendar for the week starting Monday ${start} (timezone ${posting.timezone}).
Targets (initial, adjust if performance suggests otherwise, and explain): ${targets.reels} Reels, ${targets.carousels} educational carousels, ${targets.statics} static creative(s), ${targets.storiesPerDay} story concept(s) per day.
Preferred posting times: ${posting.defaultTimes.join(", ")}. Avoid topics: ${prefs.avoidTopics.join(", ") || "none"}.
Monthly strategy: ${strategy ? JSON.stringify(strategy.body).slice(0, 6000) : "(none yet — use the pillars and audience)"}
Recent research:
${await researchDigest(21)}
Performance: ${await performanceDigest()}
Recently planned posts (avoid repeating): ${recent.map((r) => `${r.title} [${r.format}]`).join("; ") || "none"}`, { effort: "high" });

    const weekRow = await db().query(
      `insert into strategies(period_type, period_start, title, body, created_by) values ('week',$1,$2,$3,$4) returning id`,
      [start, data.theme, JSON.stringify(data), actorRef(actor)],
    );
    const created: string[] = [];
    for (const p of data.posts) {
      const at = zonedToUtc(addDays(start, p.dayOffset), p.time, posting.timezone);
      const item = await createContent({
        title: p.title, pillar: p.pillar, format: p.format, audience: p.audience, concept: `${p.concept}\n\nWhy: ${p.rationale}`,
        hook: p.hook, suggestedPublishAt: at.toISOString(), timezone: posting.timezone, strategyId: weekRow.rows[0].id,
      } as any, actor);
      created.push(item.code);
    }
    for (const s of data.stories) {
      const at = zonedToUtc(addDays(start, s.dayOffset), "10:00", posting.timezone);
      const item = await createContent({
        title: s.title, pillar: s.pillar, format: "STORY", concept: s.concept, suggestedPublishAt: at.toISOString(),
        timezone: posting.timezone, strategyId: weekRow.rows[0].id,
      } as any, actor);
      created.push(item.code);
    }
    await log(`Planned ${data.posts.length} posts and ${data.stories.length} stories`, { created });
    return { weekStart: start, strategyId: weekRow.rows[0].id, created };
  });
}

// ---------------- Copywriter + Creative Director ----------------
const packageSchema = z.object({
  hook: z.string(),
  caption: z.string(),
  cta: z.string(),
  hashtags: z.array(z.string()),
  creativeDirection: z.string(),
  slides: z.array(slideSchema).nullable(),
  storyboard: storyboardSchema.nullable(),
  reviewNotes: z.array(z.string()),
});

export async function produceContent(actor: Actor, trigger: Trigger, contentId: string, extra = "") {
  const item = await getContent(contentId);
  if (item.publish_status === "PUBLISHED") throw badRequest("Already published");
  return runAgent("copywriter", `Produce ${item.code} (${item.format})`, trigger, actor, { contentId, code: item.code }, async ({ log }) => {
    const brand = await getBrand();
    const prefs = await getSetting("content_preferences");
    const feedback = (await db().query(
      `select comment from approvals where content_id=$1 and action='REQUEST_CHANGES' order by decided_at desc limit 1`, [contentId])).rows[0]?.comment;
    const formatRules: Record<string, string> = {
      IMAGE: "Single static creative: provide exactly one slide (kind 'cover') whose headline is the on-image text (max ~12 words) and optional short body. storyboard must be null.",
      CAROUSEL: "Educational carousel: 6–9 slides: first 'cover' (scroll-stopping headline), middle 'point' or 'list' slides (one idea each, headline ≤ 10 words, body ≤ 30 words or 2–4 bullets), last 'cta'. storyboard must be null.",
      REEL: "Reel (20–45 s): storyboard with hook, 5–9 scenes (durationSeconds, visual direction, onScreenText ≤ 9 words, voiceover line), musicDirection for licensed audio, and 1–3 generationPrompts suitable for an AI video model (no real people's likeness, no patients, no logos of other brands). slides must be null.",
      STORY: "Story: one 'cover' slide (vertical) with a short headline and an interactive idea (poll/question sticker) described in creativeDirection. Caption may be short. storyboard must be null.",
    };
    await log(`Writing copy and creative direction${feedback ? " (applying requested changes)" : ""}`);
    const { data } = await structured(brand, packageSchema, `Produce the ${item.format} for this planned Instagram post.
Title: ${item.title}
Pillar: ${item.pillar}
Audience: ${item.audience || "dental and aesthetics clinic owners"}
Concept: ${item.concept}
Planned hook: ${item.hook || "(write one)"}
${formatRules[item.format]}
Caption: 80–220 words, open with the hook, educational and specific, short paragraphs, end with the CTA. Preferred CTAs: ${prefs.preferredCtas.join(" | ")}.
${feedback ? `The approver requested these changes — apply them:\n${feedback}\n` : ""}${extra ? `Additional direction: ${extra}\n` : ""}
List anything that needs fact-checking or clinician review in reviewNotes.`, { effort: "medium" });

    await updateContent(contentId, {
      hook: data.hook, caption: data.caption, cta: data.cta, hashtags: data.hashtags.map((t) => t.replace(/^#/, "").replace(/[^\p{L}\p{N}_]/gu, "")).filter(Boolean).slice(0, 30),
      creativeDirection: data.creativeDirection, slides: data.slides ?? null, storyboard: data.storyboard ?? null,
      notes: data.reviewNotes.length ? `Review notes:\n- ${data.reviewNotes.join("\n- ")}` : item.notes,
    }, actor);
    await log("Rendering creative files");
    const media = await renderCreative(actor, contentId);
    if (item.approval_status !== "PENDING_APPROVAL" && item.approval_status !== "APPROVED") {
      await db().query(`update content_items set approval_status='PENDING_APPROVAL' where id=$1`, [contentId]);
    }
    return { contentId, code: item.code, media: media.length, reviewNotes: data.reviewNotes };
  });
}

// ---------------- Analytics Specialist ----------------
export async function weeklyReport(actor: Actor, trigger: Trigger, period: "week" | "month" = "week") {
  return runAgent("analytics_specialist", `${period === "week" ? "Weekly" : "Monthly"} performance report`, trigger, actor, { period }, async ({ log }) => {
    const report = await buildReport(period);
    await log(`Report covers ${report.posts.length} post(s) with insights`);
    return { reportId: report.id, posts: report.posts.length };
  });
}

export { FORMATS };
