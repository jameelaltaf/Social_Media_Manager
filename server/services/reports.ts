/**
 * Performance reports computed only from stored Instagram insight snapshots.
 * When there is not enough data the report says so instead of guessing.
 */
import { db } from "../db/pool.js";
import { mediaPerformance } from "./insights.js";

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export async function buildReport(period: "week" | "month") {
  const end = new Date();
  const start = new Date(end.getTime() - (period === "week" ? 7 : 30) * 86400_000);
  const prevStart = new Date(start.getTime() - (end.getTime() - start.getTime()));
  const posts = await mediaPerformance(start.toISOString(), end.toISOString());
  const prevPosts = await mediaPerformance(prevStart.toISOString(), start.toISOString());

  const acct = async (before: Date) =>
    (await db().query(`select captured_at, metrics from analytics_snapshots where scope='account' and captured_at <= $1 order by captured_at desc limit 1`, [before])).rows[0] ?? null;
  const accountNow = await acct(end);
  const accountPrev = await acct(start);
  const followerChange =
    accountNow?.metrics?.followers_count != null && accountPrev?.metrics?.followers_count != null
      ? Number(accountNow.metrics.followers_count) - Number(accountPrev.metrics.followers_count)
      : null;

  const rows = posts.map((p) => ({
    igMediaId: p.ig_media_id,
    contentId: p.content_id,
    code: p.code,
    title: p.title,
    caption: p.media_meta?.caption?.slice(0, 120),
    permalink: p.media_meta?.permalink,
    format: p.format ?? (p.media_meta?.media_product_type === "REELS" ? "REEL" : p.media_meta?.media_type === "CAROUSEL_ALBUM" ? "CAROUSEL" : p.media_meta?.media_type === "IMAGE" ? "IMAGE" : p.media_meta?.media_product_type),
    pillar: p.pillar,
    postedAt: p.media_meta?.timestamp,
    metrics: p.metrics,
    engagementRate: p.engagementRate,
  }));
  const ranked = rows.filter((r) => r.engagementRate != null).sort((a, b) => b.engagementRate! - a.engagementRate!);
  const group = (key: "format" | "pillar") => {
    const out: Record<string, { posts: number; avgReach: number | null; avgEngagementRate: number | null; avgSaves: number | null; avgShares: number | null }> = {};
    for (const r of rows) {
      const k = (r[key] as string) || "Unknown";
      out[k] ??= { posts: 0, avgReach: null, avgEngagementRate: null, avgSaves: null, avgShares: null };
    }
    for (const k of Object.keys(out)) {
      const rs = rows.filter((r) => ((r[key] as string) || "Unknown") === k);
      const num = (f: string) => rs.map((r) => Number((r.metrics as any)[f])).filter(Number.isFinite);
      out[k] = {
        posts: rs.length,
        avgReach: avg(num("reach")),
        avgEngagementRate: avg(rs.map((r) => r.engagementRate).filter((x): x is number => x != null)),
        avgSaves: avg(num("saved")),
        avgShares: avg(num("shares")),
      };
    }
    return out;
  };
  const byFormat = group("format");
  const byPillar = group("pillar");

  const recommendations: string[] = [];
  const dataNotes: string[] = [];
  if (!rows.length) dataNotes.push("No published posts with insights in this period. Sync analytics after publishing.");
  if (rows.length && rows.length < 4) dataNotes.push(`Only ${rows.length} post(s) with insights — treat comparisons as directional.`);
  const fmts = Object.entries(byFormat).filter(([, v]) => v.posts >= 2 && v.avgEngagementRate != null);
  if (fmts.length >= 2) {
    fmts.sort((a, b) => b[1].avgEngagementRate! - a[1].avgEngagementRate!);
    recommendations.push(`${fmts[0][0]} had the highest average engagement rate (${(fmts[0][1].avgEngagementRate! * 100).toFixed(1)}%) across ${fmts[0][1].posts} posts; consider shifting one slot from ${fmts.at(-1)![0]}.`);
  }
  const savers = rows.filter((r) => Number.isFinite(Number((r.metrics as any).saved))).sort((a, b) => Number((b.metrics as any).saved) - Number((a.metrics as any).saved));
  if (savers[0] && Number((savers[0].metrics as any).saved) > 0) recommendations.push(`Most-saved post: "${savers[0].title ?? savers[0].caption}". Saves signal reference value — produce a follow-up on the same topic.`);
  const prevER = avg(prevPosts.map((p) => p.engagementRate).filter((x): x is number => x != null));
  const curER = avg(rows.map((r) => r.engagementRate).filter((x): x is number => x != null));
  if (prevER != null && curER != null) recommendations.push(`Average engagement rate ${curER >= prevER ? "rose" : "fell"} from ${(prevER * 100).toFixed(1)}% to ${(curER * 100).toFixed(1)}% versus the previous ${period}.`);
  if (!recommendations.length) recommendations.push("Not enough comparable data for data-driven recommendations yet; keep the initial format mix and review after more posts.");

  const body = {
    period, start: start.toISOString(), end: end.toISOString(),
    account: { latest: accountNow, previous: accountPrev, followerChange },
    posts: rows, best: ranked.slice(0, 3), weak: ranked.length > 3 ? ranked.slice(-3).reverse() : [],
    byFormat, byPillar, recommendations, dataNotes,
    definitions: { engagementRate: "total_interactions ÷ reach for each post (from Meta media insights)" },
  };
  const r = await db().query(
    `insert into reports(period_type, period_start, period_end, body) values ($1,$2,$3,$4) returning id`,
    [period, start.toISOString().slice(0, 10), end.toISOString().slice(0, 10), JSON.stringify(body)],
  );
  return { id: r.rows[0].id as string, ...body };
}
