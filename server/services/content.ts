import { z } from "zod";
import type pg from "pg";
import { db, tx, type Queryable } from "../db/pool.js";
import { sha256 } from "../auth/passwords.js";
import type { Actor } from "../lib/actor.js";
import { actorRef } from "../lib/actor.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { audit } from "./audit.js";
import { checkSafety, needsClinicalReview, type SafetyFlag } from "./safety.js";

export const FORMATS = ["IMAGE", "CAROUSEL", "REEL", "STORY"] as const;
export type Format = (typeof FORMATS)[number];

export const PILLARS = [
  "Dental Clinic Growth",
  "Patient Acquisition Strategies",
  "Instagram Marketing for Dentists",
  "Meta Ads for Dental Clinics",
  "Google Ads for Dental Clinics",
  "Aesthetic Clinic Marketing",
  "Lead Generation and Conversion",
  "Branding and Online Reputation",
  "Dental Marketing Mistakes",
  "Case Studies and Results",
] as const;

const scene = z.object({
  durationSeconds: z.number().min(1).max(60),
  visual: z.string(),
  onScreenText: z.string().default(""),
  voiceover: z.string().default(""),
});
export const storyboardSchema = z.object({
  hook: z.string(),
  scenes: z.array(scene).min(1).max(20),
  musicDirection: z.string().default(""),
  generationPrompts: z.array(z.string()).default([]),
});
export const slideSchema = z.object({
  kind: z.enum(["cover", "point", "list", "cta"]).default("point"),
  headline: z.string(),
  body: z.string().default(""),
  bullets: z.array(z.string()).default([]),
});

export const mediaRefSchema = z.object({
  mediaId: z.string().uuid(),
  role: z.enum(["image", "slide", "video", "cover"]),
});

export const contentInputSchema = z.object({
  title: z.string().min(3).max(200),
  pillar: z.enum(PILLARS),
  audience: z.string().max(500).default(""),
  format: z.enum(FORMATS),
  concept: z.string().max(5000).default(""),
  hook: z.string().max(500).default(""),
  caption: z.string().max(2200).default(""),
  cta: z.string().max(500).default(""),
  hashtags: z.array(z.string().regex(/^#?[\p{L}\p{N}_]+$/u, "Invalid hashtag")).max(30).default([]),
  storyboard: storyboardSchema.nullish(),
  slides: z.array(slideSchema).max(10).nullish(),
  creativeDirection: z.string().max(5000).default(""),
  suggestedPublishAt: z.string().datetime({ offset: true }).nullish(),
  timezone: z.string().default("America/Toronto"),
  media: z.array(mediaRefSchema).max(10).default([]),
  notes: z.string().max(5000).default(""),
  strategyId: z.string().uuid().nullish(),
});
export type ContentInput = z.infer<typeof contentInputSchema>;
/** PATCH schema: same fields, all optional, and crucially WITHOUT defaults so omitted fields are left untouched. */
export const contentPatchSchema = z
  .object(
    Object.fromEntries(
      Object.entries(contentInputSchema.shape).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.unwrap() : v).optional()]),
    ) as unknown as { [K in keyof typeof contentInputSchema.shape]: z.ZodOptional<z.ZodType<z.infer<(typeof contentInputSchema.shape)[K]>>> },
  )
  .strict();

export interface ContentMediaRow {
  position: number;
  role: "image" | "slide" | "video" | "cover";
  media_asset_id: string;
  sha256: string;
  mime: string;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  storage_key: string;
  source: string;
}

export interface ContentItem {
  id: string;
  code: string;
  title: string;
  pillar: string;
  audience: string;
  format: Format;
  concept: string;
  hook: string;
  caption: string;
  cta: string;
  hashtags: string[];
  storyboard: z.infer<typeof storyboardSchema> | null;
  slides: z.infer<typeof slideSchema>[] | null;
  creative_direction: string;
  suggested_publish_at: string | null;
  timezone: string;
  ig_account_id: string | null;
  approval_status: "DRAFT" | "PENDING_APPROVAL" | "CHANGES_REQUESTED" | "APPROVED" | "REJECTED";
  publish_status: "NOT_SCHEDULED" | "SCHEDULED" | "PUBLISHING" | "PUBLISHED" | "FAILED";
  revision: number;
  content_hash: string;
  safety_flags: SafetyFlag[];
  requires_clinical_review: boolean;
  clinical_review: { by: string; byName: string; at: string; content_hash: string; note: string } | null;
  notes: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  published_media_id: string | null;
  permalink: string | null;
  published_at: string | null;
  ig_user_id: string | null;
  ig_username: string | null;
  media: ContentMediaRow[];
}

const normTag = (t: string) => t.replace(/^#/, "");

/** The exact caption text sent to Instagram: caption, then hashtags. */
export function publishCaption(item: Pick<ContentItem, "caption" | "hashtags">): string {
  const tags = item.hashtags.map((t) => `#${normTag(t)}`).join(" ");
  return [item.caption.trim(), tags].filter(Boolean).join("\n\n");
}

/**
 * Hash binding an approval to the exact publishable payload: destination account, format,
 * final caption text and the ordered media bytes (by sha256).
 */
export function computeContentHash(input: {
  igUserId: string | null;
  format: Format;
  caption: string;
  hashtags: string[];
  media: { sha256: string; role: string; position: number }[];
}): string {
  const canonical = JSON.stringify({
    v: 1,
    account: input.igUserId ?? null,
    format: input.format,
    caption: publishCaption({ caption: input.caption, hashtags: input.hashtags }),
    media: [...input.media]
      .sort((a, b) => a.position - b.position)
      .map((m) => ({ p: m.position, r: m.role, h: m.sha256 })),
  });
  return sha256(canonical);
}

const ITEM_SQL = `
  select c.*, a.ig_user_id, a.username as ig_username,
    coalesce((select json_agg(json_build_object(
        'position', cm.position, 'role', cm.role, 'media_asset_id', m.id, 'sha256', m.sha256, 'mime', m.mime,
        'width', m.width, 'height', m.height, 'duration_seconds', m.duration_seconds,
        'storage_key', m.storage_key, 'source', m.source) order by cm.position)
      from content_media cm join media_assets m on m.id = cm.media_asset_id where cm.content_id = c.id), '[]') as media
  from content_items c left join ig_accounts a on a.id = c.ig_account_id`;

export async function getContent(id: string, q: Queryable = db(), lock = false): Promise<ContentItem> {
  if (lock) await q.query(`select id from content_items where id=$1 for update`, [id]);
  const r = await q.query(`${ITEM_SQL} where c.id=$1`, [id]);
  if (!r.rows[0]) throw notFound("Content not found");
  return r.rows[0];
}

export async function listContent(filter: { from?: string; to?: string; status?: string; format?: string } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.from) {
    params.push(filter.from);
    where.push(`c.suggested_publish_at >= $${params.length}`);
  }
  if (filter.to) {
    params.push(filter.to);
    where.push(`c.suggested_publish_at < $${params.length}`);
  }
  if (filter.status) {
    params.push(filter.status.split(","));
    where.push(`c.approval_status = any($${params.length})`);
  }
  if (filter.format) {
    params.push(filter.format);
    where.push(`c.format = $${params.length}`);
  }
  const r = await db().query(
    `${ITEM_SQL} ${where.length ? "where " + where.join(" and ") : ""} order by c.suggested_publish_at nulls last, c.created_at desc limit 500`,
    params,
  );
  return r.rows as ContentItem[];
}

async function defaultAccountId(q: Queryable): Promise<string | null> {
  const r = await q.query(`select id from ig_accounts order by is_default desc, created_at asc limit 1`);
  return r.rows[0]?.id ?? null;
}

async function nextCode(q: Queryable): Promise<string> {
  const n = (await q.query(`select nextval('content_code_seq') as n`)).rows[0].n;
  const d = new Date();
  return `FD-${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(n).padStart(4, "0")}`;
}

async function setMedia(client: pg.PoolClient, contentId: string, media: ContentInput["media"]) {
  await client.query(`delete from content_media where content_id=$1`, [contentId]);
  for (const [i, m] of media.entries()) {
    const exists = await client.query(`select 1 from media_assets where id=$1`, [m.mediaId]);
    if (!exists.rowCount) throw badRequest(`Media ${m.mediaId} does not exist`);
    await client.query(`insert into content_media(content_id, position, media_asset_id, role) values ($1,$2,$3,$4)`, [
      contentId,
      i,
      m.mediaId,
      m.role,
    ]);
  }
}

function safetyTexts(item: Pick<ContentItem, "caption" | "hook" | "cta" | "slides" | "storyboard" | "title">): string[] {
  return [
    item.title,
    item.caption,
    item.hook,
    item.cta,
    ...(item.slides ?? []).flatMap((s) => [s.headline, s.body, ...s.bullets]),
    ...(item.storyboard?.scenes ?? []).flatMap((s) => [s.onScreenText, s.voiceover]),
    item.storyboard?.hook ?? "",
  ];
}

/** Recompute hash + safety, snapshot a revision when the publishable payload changed. Returns whether it changed. */
async function refreshDerived(client: pg.PoolClient, id: string, actor: Actor, forceRevision: boolean) {
  const item = await getContent(id, client);
  const hash = computeContentHash({
    igUserId: item.ig_user_id,
    format: item.format,
    caption: item.caption,
    hashtags: item.hashtags,
    media: item.media,
  });
  const flags = checkSafety(safetyTexts(item));
  const changed = hash !== item.content_hash;
  const revision = changed || forceRevision ? item.revision + 1 : item.revision;
  await client.query(
    `update content_items set content_hash=$2, safety_flags=$3, requires_clinical_review=$4, revision=$5, updated_at=now() where id=$1`,
    [id, hash, JSON.stringify(flags), needsClinicalReview(flags), revision],
  );
  if (changed || forceRevision) {
    const fresh = await getContent(id, client);
    await client.query(
      `insert into content_revisions(content_id, revision, content_hash, snapshot, created_by) values ($1,$2,$3,$4,$5)
       on conflict (content_id, revision) do nothing`,
      [id, fresh.revision, hash, JSON.stringify(fresh), actorRef(actor)],
    );
  }
  return { changed, hash };
}

export async function createContent(input: ContentInput, actor: Actor): Promise<ContentItem> {
  const data = contentInputSchema.parse(input);
  const id = await tx(async (client) => {
    const code = await nextCode(client);
    const account = await defaultAccountId(client);
    const r = await client.query(
      `insert into content_items(code, title, pillar, audience, format, concept, hook, caption, cta, hashtags, storyboard, slides,
         creative_direction, suggested_publish_at, timezone, ig_account_id, notes, strategy_id, created_by, content_hash, revision,
         approval_status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'',0,'PENDING_APPROVAL') returning id`,
      [
        code, data.title, data.pillar, data.audience, data.format, data.concept, data.hook, data.caption, data.cta,
        data.hashtags.map(normTag), data.storyboard ? JSON.stringify(data.storyboard) : null,
        data.slides ? JSON.stringify(data.slides) : null, data.creativeDirection, data.suggestedPublishAt ?? null,
        data.timezone, account, data.notes, data.strategyId ?? null, actorRef(actor),
      ],
    );
    const newId = r.rows[0].id as string;
    await setMedia(client, newId, data.media);
    await refreshDerived(client, newId, actor, true);
    await audit(actor, "content.created", "content", newId, { code, format: data.format, status: "PENDING_APPROVAL" }, client);
    return newId;
  });
  return getContent(id);
}

const COLS: Record<string, string> = {
  title: "title", pillar: "pillar", audience: "audience", format: "format", concept: "concept", hook: "hook",
  caption: "caption", cta: "cta", hashtags: "hashtags", storyboard: "storyboard", slides: "slides",
  creativeDirection: "creative_direction", suggestedPublishAt: "suggested_publish_at", timezone: "timezone",
  notes: "notes", strategyId: "strategy_id",
};

/**
 * Update content. If the publishable payload (account, format, caption, hashtags, media) changes, or the date
 * of an item that was approved changes, any approval is invalidated and the item returns to PENDING_APPROVAL.
 */
export async function updateContent(id: string, patch: z.infer<typeof contentPatchSchema>, actor: Actor) {
  const data = contentPatchSchema.parse(patch);
  await tx(async (client) => {
    const before = await getContent(id, client, true);
    if (before.publish_status === "PUBLISHED") throw conflict("Published content cannot be edited");
    if (before.publish_status === "PUBLISHING") throw conflict("Content is being published right now");
    const sets: string[] = [];
    const params: unknown[] = [id];
    for (const [k, col] of Object.entries(COLS)) {
      if (!(k in data)) continue;
      let v = (data as any)[k];
      if (k === "hashtags") v = (v as string[]).map(normTag);
      if ((k === "storyboard" || k === "slides") && v != null) v = JSON.stringify(v);
      params.push(v ?? null);
      sets.push(`${col}=$${params.length}`);
    }
    if (sets.length) await client.query(`update content_items set ${sets.join(", ")}, updated_at=now() where id=$1`, params);
    if (data.media) await setMedia(client, id, data.media);
    const { changed } = await refreshDerived(client, id, actor, false);
    const dateChanged =
      "suggestedPublishAt" in data &&
      (before.suggested_publish_at ? new Date(before.suggested_publish_at).toISOString() : null) !==
        (data.suggestedPublishAt ? new Date(data.suggestedPublishAt).toISOString() : null);
    const wasApproved = before.approval_status === "APPROVED";
    if ((changed || dateChanged) && wasApproved) {
      await invalidateApprovals(client, id, changed ? "content changed after approval" : "schedule changed after approval", actor);
    }
    await audit(actor, "content.updated", "content", id, {
      fields: Object.keys(data),
      payloadChanged: changed,
      approvalInvalidated: (changed || dateChanged) && wasApproved,
    }, client);
  });
  return getContent(id);
}

export async function invalidateApprovals(client: pg.PoolClient, contentId: string, reason: string, actor: Actor) {
  const r = await client.query(
    `update approvals set invalidated_at=now(), invalidated_reason=$2
     where content_id=$1 and invalidated_at is null and consumed_at is null and action in ('APPROVE_PUBLISH','APPROVE_SCHEDULE')
     returning id`,
    [contentId, reason],
  );
  await client.query(
    `update content_items set approval_status='PENDING_APPROVAL', publish_status='NOT_SCHEDULED', updated_at=now() where id=$1`,
    [contentId],
  );
  if (r.rowCount) await audit(actor, "approval.invalidated", "content", contentId, { reason, approvals: r.rows.map((x) => x.id) }, client);
}

/** Checks Instagram's publishing requirements. Returns a list of human-readable problems (empty = publishable). */
export function publishProblems(item: ContentItem): string[] {
  const p: string[] = [];
  if (!item.ig_user_id) p.push("No Instagram account selected");
  const cap = publishCaption(item);
  if (item.format !== "STORY" && !item.caption.trim()) p.push("Caption is empty");
  if (cap.length > 2200) p.push(`Caption is ${cap.length} characters (Instagram maximum is 2,200)`);
  if (item.hashtags.length > 30) p.push("More than 30 hashtags");
  const visual = item.media.filter((m) => m.role !== "cover");
  const images = visual.filter((m) => m.mime === "image/jpeg");
  const videos = visual.filter((m) => m.mime === "video/mp4");
  const ratioOk = (m: ContentMediaRow) => !m.width || !m.height || (m.width / m.height >= 0.79 && m.width / m.height <= 1.92);
  switch (item.format) {
    case "IMAGE":
      if (visual.length !== 1 || images.length !== 1) p.push("A single-image post needs exactly one JPEG image");
      else if (!ratioOk(images[0])) p.push("Image aspect ratio must be between 4:5 and 1.91:1");
      break;
    case "CAROUSEL":
      if (visual.length < 2 || visual.length > 10) p.push("A carousel needs 2–10 slides");
      if (images.some((m) => !ratioOk(m))) p.push("Carousel images must be between 4:5 and 1.91:1");
      break;
    case "REEL":
      if (videos.length !== 1 || visual.length !== 1) p.push("A Reel needs exactly one MP4 video");
      else {
        const v = videos[0];
        const d = Number(v.duration_seconds ?? 0);
        if (d < 3 || d > 900) p.push("Reel duration must be between 3 seconds and 15 minutes");
        if (v.width && v.height && v.height <= v.width) p.push("Reels should be vertical (9:16)");
      }
      break;
    case "STORY":
      if (visual.length !== 1) p.push("A Story needs exactly one image or video");
      break;
  }
  return p;
}
