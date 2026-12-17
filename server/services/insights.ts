/**
 * Instagram analytics. Every number stored here came from Meta's Graph API in this run.
 * Metrics Meta does not return (deprecated, not applicable to the media type, missing permission)
 * are recorded as unavailable with Meta's reason — never as zero.
 */
import { config } from "../config.js";
import { db } from "../db/pool.js";
import type { Actor } from "../lib/actor.js";
import { notConfigured } from "../lib/errors.js";
import { audit } from "./audit.js";
import { graph, MetaApiError } from "./instagram/graph.js";

export const ACCOUNT_TOTAL_METRICS = [
  "reach", "views", "accounts_engaged", "total_interactions", "likes", "comments", "saves", "shares",
  "profile_views", "website_clicks", "profile_links_taps", "follows_and_unfollows",
];
const MEDIA_METRICS: Record<string, string[]> = {
  FEED: ["reach", "views", "likes", "comments", "saved", "shares", "total_interactions", "profile_visits", "follows"],
  REELS: ["reach", "views", "likes", "comments", "saved", "shares", "total_interactions", "ig_reels_avg_watch_time", "ig_reels_video_view_total_time"],
  STORY: ["reach", "views", "replies", "shares", "total_interactions", "navigation"],
};

type Unavailable = { metric: string; reason: string };

function valueOf(entry: { values?: { value: any }[]; total_value?: { value: any } }) {
  if (entry.total_value) return entry.total_value.value;
  const v = entry.values?.at(-1)?.value;
  return v;
}

/** Ask for metrics together; if Meta rejects the set, ask one by one so one bad metric doesn't hide the rest. */
async function fetchMetrics(objectId: string, metrics: string[], params: Record<string, string>) {
  const g = graph();
  const values: Record<string, unknown> = {};
  const unavailable: Unavailable[] = [];
  const take = (data: { name: string }[]) => {
    for (const e of data as any[]) {
      const v = valueOf(e);
      if (v !== undefined && v !== null) values[e.name] = v;
    }
  };
  try {
    take((await g.insights(objectId, { metric: metrics.join(","), ...params })).data);
  } catch (e) {
    if (!(e instanceof MetaApiError) || e.httpStatus === 0 || e.meta.code === 190) throw e; // network / bad token: surface it
    for (const m of metrics) {
      try {
        take((await g.insights(objectId, { metric: m, ...params })).data);
      } catch (inner) {
        if (inner instanceof MetaApiError && inner.meta.code === 190) throw inner;
        unavailable.push({ metric: m, reason: (inner as Error).message });
      }
    }
  }
  for (const m of metrics) if (!(m in values) && !unavailable.some((u) => u.metric === m)) unavailable.push({ metric: m, reason: "Not returned by Meta" });
  return { values, unavailable };
}

function igUser() {
  const c = config();
  if (!c.META_ACCESS_TOKEN) throw notConfigured("Instagram is not connected: set META_ACCESS_TOKEN on the server");
  if (!c.IG_USER_ID) throw notConfigured("IG_USER_ID is not set");
  return c.IG_USER_ID;
}

/** Fetch account profile; also ensures the account row exists (used as publishing destination). */
export async function verifyAccount(actor: Actor) {
  const id = igUser();
  const profile = await graph().getAccount(id);
  const r = await db().query(
    `insert into ig_accounts(ig_user_id, username, is_default, last_verified_at, last_profile)
     values ($1,$2, not exists (select 1 from ig_accounts), now(), $3)
     on conflict (ig_user_id) do update set username=excluded.username, last_verified_at=now(), last_profile=excluded.last_profile
     returning *`,
    [profile.id, profile.username, JSON.stringify(profile)],
  );
  await db().query(`update content_items set ig_account_id=$1 where ig_account_id is null and publish_status <> 'PUBLISHED'`, [r.rows[0].id]);
  await audit(actor, "instagram.account_verified", "ig_account", r.rows[0].id, { username: profile.username });
  return { account: r.rows[0], profile };
}

export async function syncAccountInsights(actor: Actor, days = 7) {
  const id = igUser();
  const profile = await graph().getAccount(id);
  const until = Math.floor(Date.now() / 1000);
  const since = until - days * 86400;
  const totals = await fetchMetrics(id, ACCOUNT_TOTAL_METRICS, {
    period: "day", metric_type: "total_value", since: String(since), until: String(until),
  });
  const metrics: Record<string, unknown> = {
    followers_count: profile.followers_count,
    follows_count: profile.follows_count,
    media_count: profile.media_count,
    window_days: days,
    ...Object.fromEntries(Object.entries(totals.values).map(([k, v]) => [`${k}_${days}d`, v])),
  };
  for (const k of Object.keys(metrics)) if (metrics[k] === undefined) delete metrics[k];
  const r = await db().query(
    `insert into analytics_snapshots(ig_user_id, scope, metrics, unavailable) values ($1,'account',$2,$3) returning *`,
    [id, JSON.stringify(metrics), JSON.stringify(totals.unavailable)],
  );
  await audit(actor, "analytics.account_synced", "analytics", r.rows[0].id, { metrics: Object.keys(metrics) });
  return r.rows[0];
}

export async function syncMediaInsights(actor: Actor, limit = 30) {
  const id = igUser();
  const list = await graph().listMedia(id, limit);
  const out = [];
  for (const m of list.data) {
    const kind = m.media_product_type === "REELS" ? "REELS" : m.media_product_type === "STORY" ? "STORY" : "FEED";
    const ins = await fetchMetrics(m.id, MEDIA_METRICS[kind], {});
    const metrics = { like_count: m.like_count, comments_count: m.comments_count, ...ins.values };
    for (const k of Object.keys(metrics)) if ((metrics as any)[k] === undefined) delete (metrics as any)[k];
    const r = await db().query(
      `insert into analytics_snapshots(ig_user_id, scope, ig_media_id, metrics, unavailable, media_meta) values ($1,'media',$2,$3,$4,$5) returning id`,
      [id, m.id, JSON.stringify(metrics), JSON.stringify(ins.unavailable), JSON.stringify({
        media_type: m.media_type, media_product_type: m.media_product_type, permalink: m.permalink, timestamp: m.timestamp,
        caption: (m.caption ?? "").slice(0, 300), thumbnail_url: m.thumbnail_url ?? m.media_url,
      })],
    );
    out.push({ snapshotId: r.rows[0].id, mediaId: m.id });
  }
  await audit(actor, "analytics.media_synced", "analytics", null, { count: out.length });
  return out;
}

/** Daily check that published posts still exist on Instagram. */
export async function verifyPublished(actor: Actor) {
  const rows = (await db().query(`select id, published_media_id from content_items where publish_status='PUBLISHED' and published_media_id is not null and published_at > now() - interval '60 days'`)).rows;
  const problems = [];
  for (const r of rows) {
    try {
      await graph().getMedia(r.published_media_id);
    } catch (e) {
      problems.push({ contentId: r.id, mediaId: r.published_media_id, error: (e as Error).message });
      await audit(actor, "publish.verify_failed", "content", r.id, { error: (e as Error).message });
    }
  }
  return { checked: rows.length, problems };
}

export async function overview() {
  const acct = (await db().query(`select * from analytics_snapshots where scope='account' order by captured_at desc limit 1`)).rows[0] ?? null;
  const series = (
    await db().query(
      `select captured_at, (metrics->>'followers_count')::int as followers, metrics->>'reach_7d' as reach_7d
       from analytics_snapshots where scope='account' and captured_at > now() - interval '120 days' order by captured_at`,
    )
  ).rows;
  const counts = (
    await db().query(`select
      count(*) filter (where approval_status='PENDING_APPROVAL') as pending,
      count(*) filter (where publish_status='PUBLISHED' and published_at > now() - interval '7 days') as published_7d,
      count(*) filter (where publish_status='PUBLISHED') as published_total,
      count(*) filter (where publish_status='SCHEDULED') as scheduled,
      count(*) filter (where publish_status='FAILED') as failed
      from content_items`)
  ).rows[0];
  const m = acct?.metrics ?? {};
  const engagementRate =
    m.total_interactions_7d !== undefined && m.reach_7d ? Number(m.total_interactions_7d) / Number(m.reach_7d) : null;
  return {
    connected: Boolean(config().META_ACCESS_TOKEN),
    lastSyncedAt: acct?.captured_at ?? null,
    account: acct ? { metrics: m, unavailable: acct.unavailable } : null,
    engagementRate,
    engagementRateDefinition: "total interactions ÷ accounts reached, last 7 days (Meta account insights)",
    followerSeries: series,
    counts: Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, Number(v)])),
  };
}

/** Latest snapshot per published media, joined to our content records where possible. */
export async function mediaPerformance(sinceIso?: string, untilIso?: string) {
  const r = await db().query(
    `select distinct on (s.ig_media_id) s.ig_media_id, s.captured_at, s.metrics, s.unavailable, s.media_meta,
       c.id as content_id, c.code, c.title, c.pillar, c.format
     from analytics_snapshots s left join content_items c on c.published_media_id = s.ig_media_id
     where s.scope='media'
       and ($1::timestamptz is null or (s.media_meta->>'timestamp')::timestamptz >= $1)
       and ($2::timestamptz is null or (s.media_meta->>'timestamp')::timestamptz < $2)
     order by s.ig_media_id, s.captured_at desc`,
    [sinceIso ?? null, untilIso ?? null],
  );
  return r.rows.map((row) => {
    const reach = Number(row.metrics.reach ?? NaN);
    const inter = Number(row.metrics.total_interactions ?? NaN);
    return { ...row, engagementRate: Number.isFinite(reach) && reach > 0 && Number.isFinite(inter) ? inter / reach : null };
  });
}
