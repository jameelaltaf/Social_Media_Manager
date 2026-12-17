/**
 * Turns Business Discovery results into comparable account metrics.
 * Only numbers Meta returns are used. Missing likes (hidden by the owner) or missing follower counts
 * make the derived metric "unavailable" (null), never zero.
 */
export interface DiscoveredMedia {
  id: string;
  caption?: string;
  media_type: string;
  media_product_type?: string;
  permalink?: string;
  timestamp: string;
  like_count?: number;
  comments_count?: number;
}

export interface AccountMetrics {
  username: string;
  name: string | null;
  followers: number | null;
  postsAnalysed: number;
  reelShare: number | null;
  medianInteractions: number | null;
  medianInteractionRate: number | null; // (likes + comments) / followers, per post
  reelMedianRate: number | null;
  carouselMedianRate: number | null;
  imageMedianRate: number | null;
  breakouts: { permalink: string | null; type: string; date: string; interactions: number; timesMedian: number; hook: string }[];
  oldestPost: string | null;
  newestPost: string | null;
}

/** A post counts as a breakout when its likes + comments are at least this multiple of the account's median. */
export const BREAKOUT_MULTIPLE = 3;

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export const kindOf = (m: DiscoveredMedia) =>
  m.media_product_type === "REELS" ? "Reel" : m.media_type === "CAROUSEL_ALBUM" ? "Carousel" : m.media_type === "VIDEO" ? "Video" : "Image";

export function interactions(m: DiscoveredMedia): number | null {
  if (m.like_count === undefined || m.like_count === null) return null; // likes hidden: unavailable
  return m.like_count + (m.comments_count ?? 0);
}

export function firstLine(caption?: string) {
  return (caption ?? "").split("\n").map((l) => l.trim()).find(Boolean)?.slice(0, 140) ?? "";
}

export function scanAccount(
  profile: { username: string; name?: string; followers_count?: number },
  media: DiscoveredMedia[],
): AccountMetrics {
  const followers = typeof profile.followers_count === "number" ? profile.followers_count : null;
  const withI = media.map((m) => ({ m, i: interactions(m) })).filter((x): x is { m: DiscoveredMedia; i: number } => x.i !== null);
  const rate = (xs: { i: number }[]) => (followers && xs.length ? median(xs.map((x) => x.i / followers)) : null);
  const byKind = (k: string) => withI.filter((x) => kindOf(x.m) === k);
  const med = median(withI.map((x) => x.i));
  const breakouts =
    med && med > 0
      ? withI
          .filter((x) => x.i >= BREAKOUT_MULTIPLE * med)
          .sort((a, b) => b.i - a.i)
          .slice(0, 3)
          .map((x) => ({
            permalink: x.m.permalink ?? null,
            type: kindOf(x.m),
            date: x.m.timestamp.slice(0, 10),
            interactions: x.i,
            timesMedian: Math.round((x.i / med) * 10) / 10,
            hook: firstLine(x.m.caption),
          }))
      : [];
  const dates = media.map((m) => m.timestamp).sort();
  return {
    username: profile.username,
    name: profile.name ?? null,
    followers,
    postsAnalysed: media.length,
    reelShare: media.length ? media.filter((m) => kindOf(m) === "Reel").length / media.length : null,
    medianInteractions: med,
    medianInteractionRate: rate(withI),
    reelMedianRate: rate(byKind("Reel")),
    carouselMedianRate: rate(byKind("Carousel")),
    imageMedianRate: rate(byKind("Image")),
    breakouts,
    oldestPost: dates[0]?.slice(0, 10) ?? null,
    newestPost: dates[dates.length - 1]?.slice(0, 10) ?? null,
  };
}
