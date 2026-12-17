import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app.js";
import { db } from "../server/db/pool.js";
import { syncAccountInsights, syncMediaInsights, verifyAccount } from "../server/services/insights.js";
import { checkSafety } from "../server/services/safety.js";
import { installFakeMeta, makeAccount, makeUsers, resetDb } from "./helpers.js";
import { createApiToken } from "../server/auth/users.js";
import { buildReport } from "../server/services/reports.js";

let users: Awaited<ReturnType<typeof makeUsers>>;
beforeEach(async () => {
  await resetDb();
  users = await makeUsers();
});

describe("insights", () => {
  it("stores only metrics Meta returned and records the rest as unavailable", async () => {
    const meta = installFakeMeta();
    meta.insightsAllowed = new Set(["reach", "likes"]);
    const { profile } = await verifyAccount(users.owner);
    expect(profile.username).toBe("firasdigital_dental");
    const snap = await syncAccountInsights(users.owner);
    expect(snap.metrics.followers_count).toBe(1234);
    expect(snap.metrics.reach_7d).toBeDefined();
    expect(snap.metrics.shares_7d).toBeUndefined();
    expect(snap.unavailable.map((u: any) => u.metric)).toContain("shares");
    expect(JSON.stringify(snap)).not.toContain("test-meta-token");

    await syncMediaInsights(users.owner);
    const media = (await db().query(`select * from analytics_snapshots where scope='media'`)).rows[0];
    expect(media.metrics.reach).toBeDefined();
    expect(media.metrics.saved).toBeUndefined();

    const report = await buildReport("week");
    expect(report.posts).toHaveLength(1);
    expect(report.dataNotes.join(" ")).toMatch(/directional/);
  });
});

describe("safety checker", () => {
  it("does not flag ordinary marketing education", () => {
    expect(checkSafety(["Here are three ways to make your clinic's booking page easier to use."])).toHaveLength(0);
  });
  it("flags before/after and testimonials", () => {
    const ids = checkSafety(["See our before/after gallery", "★★★★★ amazing"]).map((f) => f.id);
    expect(ids).toEqual(expect.arrayContaining(["before_after", "testimonial"]));
  });
});

describe("HTTP API", () => {
  it("requires login, enforces the CSRF header and keeps secrets out of responses", async () => {
    installFakeMeta();
    await makeAccount();
    const app = createApp();
    await request(app).get("/api/content").expect(401);
    const login = await request(app).post("/api/auth/login").send({ email: "approver@test.dev", password: "password-123456" }).expect(200);
    const cookie = login.headers["set-cookie"];
    expect(String(cookie)).toMatch(/HttpOnly/i);
    await request(app).get("/api/content").set("Cookie", cookie).expect(200);
    await request(app).post("/api/content").set("Cookie", cookie).send({}).expect(403);
    const status = await request(app).get("/api/status").set("Cookie", cookie).expect(200);
    expect(JSON.stringify(status.body)).not.toContain("test-meta-token");
    expect(status.body.instagram.configured).toBe(true);
  });

  it("agent tokens can draft content but cannot approve", async () => {
    installFakeMeta();
    await makeAccount();
    const app = createApp();
    const { token } = await createApiToken("claude-code", users.owner.id);
    const created = await request(app)
      .post("/api/content")
      .set("Authorization", `Bearer ${token}`)
      .send({ title: "Agent draft post", pillar: "Dental Clinic Growth", format: "CAROUSEL", caption: "Draft" })
      .expect(201);
    expect(created.body.item.approval_status).toBe("PENDING_APPROVAL");
    const it = created.body.item;
    await request(app)
      .post(`/api/content/${it.id}/decision`)
      .set("Authorization", `Bearer ${token}`)
      .send({ action: "APPROVE_PUBLISH", expectedHash: it.content_hash, expectedRevision: it.revision })
      .expect(403);
  });

  it("serves stored media publicly by content hash", async () => {
    installFakeMeta();
    const app = createApp();
    const { storeMedia } = await import("../server/services/media.js");
    const sharp = (await import("sharp")).default;
    const jpg = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#123456" } }).jpeg().toBuffer();
    const m = await storeMedia({ data: jpg, mime: "image/jpeg", source: "upload" }, users.owner);
    const res = await request(app).get(`/media/${m.storage_key}`).expect(200);
    expect(res.headers["content-type"]).toBe("image/jpeg");
  });
});
