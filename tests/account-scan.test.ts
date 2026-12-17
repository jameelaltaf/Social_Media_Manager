import { describe, expect, it } from "vitest";
import { InstagramGraph } from "../server/services/instagram/graph.js";
import { scanAccount, type DiscoveredMedia } from "../server/services/research/accountScan.js";

const post = (i: number, likes: number | undefined, type = "VIDEO", product = "REELS"): DiscoveredMedia => ({
  id: String(i),
  caption: `Hook ${i}\nmore text`,
  media_type: type,
  media_product_type: product,
  permalink: `https://www.instagram.com/reel/${i}/`,
  timestamp: `2026-12-${String(10 + i).padStart(2, "0")}T10:00:00+0000`,
  like_count: likes,
  comments_count: likes === undefined ? undefined : 10,
});

describe("scanAccount", () => {
  it("computes medians, rates by format and breakouts from Meta's numbers only", () => {
    const media = [post(1, 90), post(2, 90), post(3, 990), post(4, 40, "CAROUSEL_ALBUM", "FEED"), post(5, 90, "IMAGE", "FEED")];
    const m = scanAccount({ username: "agency", followers_count: 10000 }, media);
    expect(m.postsAnalysed).toBe(5);
    expect(m.medianInteractions).toBe(100);
    expect(m.reelShare).toBeCloseTo(0.6);
    expect(m.reelMedianRate).toBeCloseTo(0.01);
    expect(m.carouselMedianRate).toBeCloseTo(0.005);
    expect(m.breakouts).toHaveLength(1);
    expect(m.breakouts[0]).toMatchObject({ type: "Reel", interactions: 1000, timesMedian: 10, hook: "Hook 3" });
  });

  it("treats hidden likes and missing followers as unavailable, not zero", () => {
    const m = scanAccount({ username: "hidden" }, [post(1, undefined), post(2, undefined)]);
    expect(m.followers).toBeNull();
    expect(m.medianInteractions).toBeNull();
    expect(m.medianInteractionRate).toBeNull();
    expect(m.breakouts).toEqual([]);
  });
});

describe("InstagramGraph.businessDiscovery", () => {
  it("calls the official endpoint with a sanitised username and keeps the token in the header", async () => {
    let seen = { url: "", auth: "" };
    const g = new InstagramGraph({
      host: "graph.facebook.com",
      version: "v23.0",
      token: "tok",
      fetchImpl: async (url, init) => {
        seen = { url, auth: String((init?.headers as Record<string, string>).Authorization) };
        return new Response(JSON.stringify({ business_discovery: { id: "1", username: "x", followers_count: 5, media: { data: [] } } }));
      },
    });
    const r = await g.businessDiscovery("17841423846852472", "some.agency\"}{evil", 10);
    expect(r.business_discovery.username).toBe("x");
    const fields = new URL(seen.url).searchParams.get("fields")!;
    expect(fields).toContain("business_discovery.username(some.agencyevil)");
    expect(fields).toContain("media.limit(10)");
    expect(seen.url).not.toContain("tok");
    expect(seen.auth).toBe("Bearer tok");
  });
});
