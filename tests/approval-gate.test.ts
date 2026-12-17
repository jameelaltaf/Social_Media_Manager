import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "../server/db/pool.js";
import { decide, clinicalReview } from "../server/services/approval.js";
import { getContent, updateContent, computeContentHash } from "../server/services/content.js";
import { publishApproved, publishDueScheduled, retryPublish } from "../server/services/publisher.js";
import { mediaDir } from "../server/services/media.js";
import { systemActor, type Actor } from "../server/lib/actor.js";
import { installFakeMeta, makeAccount, makeImagePost, makeUsers, resetDb } from "./helpers.js";

let users: Awaited<ReturnType<typeof makeUsers>>;
const agent: Actor = { type: "agent", id: "00000000-0000-0000-0000-000000000001", label: "agent:test" };

const approve = (item: { content_hash: string; revision: number }, extra: Record<string, unknown> = {}) => ({
  action: "APPROVE_PUBLISH" as const,
  expectedHash: item.content_hash,
  expectedRevision: item.revision,
  acknowledgedFlags: [],
  comment: "",
  ...extra,
});

beforeEach(async () => {
  await resetDb();
  users = await makeUsers();
  await makeAccount();
});

describe("content lifecycle", () => {
  it("new content starts as PENDING_APPROVAL with a revision snapshot", async () => {
    installFakeMeta();
    const item = await makeImagePost(users.editor);
    expect(item.approval_status).toBe("PENDING_APPROVAL");
    expect(item.publish_status).toBe("NOT_SCHEDULED");
    expect(item.revision).toBe(1);
    const revs = await db().query(`select * from content_revisions where content_id=$1`, [item.id]);
    expect(revs.rowCount).toBe(1);
  });

  it("hash covers caption, hashtags, media order and destination account", () => {
    const base = { igUserId: "1", format: "IMAGE" as const, caption: "a", hashtags: ["x"], media: [{ sha256: "s1", role: "image", position: 0 }] };
    const h = computeContentHash(base);
    expect(computeContentHash({ ...base })).toBe(h);
    expect(computeContentHash({ ...base, caption: "b" })).not.toBe(h);
    expect(computeContentHash({ ...base, hashtags: ["y"] })).not.toBe(h);
    expect(computeContentHash({ ...base, igUserId: "2" })).not.toBe(h);
    expect(computeContentHash({ ...base, media: [{ sha256: "s2", role: "image", position: 0 }] })).not.toBe(h);
  });
});

describe("approval permissions", () => {
  it("editors, agents and the system cannot approve", async () => {
    installFakeMeta();
    const item = await makeImagePost(users.editor);
    await expect(decide(item.id, approve(item), users.editor)).rejects.toMatchObject({ status: 403 });
    await expect(decide(item.id, approve(item), agent)).rejects.toMatchObject({ status: 403 });
    await expect(decide(item.id, approve(item), systemActor())).rejects.toMatchObject({ status: 403 });
    await expect(publishApproved(item.id, agent, { mode: "immediate" })).rejects.toMatchObject({ status: 403 });
    expect((await getContent(item.id)).approval_status).toBe("PENDING_APPROVAL");
  });

  it("publishing without an approval is blocked even for an approver", async () => {
    const meta = installFakeMeta();
    const item = await makeImagePost(users.editor);
    await expect(publishApproved(item.id, users.approver, { mode: "immediate" })).rejects.toMatchObject({ status: 409 });
    expect(meta.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("refuses approval if the content changed since the approver viewed it", async () => {
    installFakeMeta();
    const item = await makeImagePost(users.editor);
    await updateContent(item.id, { caption: "Edited by someone else" }, users.editor);
    await expect(decide(item.id, approve(item), users.approver)).rejects.toMatchObject({ status: 409 });
  });
});

describe("approve & publish", () => {
  it("publishes once, records Meta's media id and approver, and blocks duplicates", async () => {
    const meta = installFakeMeta();
    const item = await makeImagePost(users.editor);
    const res = await decide(item.id, approve(item), users.approver);
    expect(res.publish?.ok).toBe(true);
    expect(res.publish?.igMediaId).toMatch(/^1790/);

    const after = await getContent(item.id);
    expect(after.publish_status).toBe("PUBLISHED");
    expect(after.published_media_id).toBe(res.publish?.igMediaId);
    expect(after.permalink).toContain("instagram.com");

    const create = meta.calls.find((c) => c.method === "POST" && c.path.endsWith("/media"))!;
    expect(create.params.image_url).toMatch(/^https:\/\/test\.example\.com\/media\/[0-9a-f]{64}\.jpg$/);
    expect(create.params.caption).toBe(
      "Most clinic websites make booking harder than it needs to be.\n\n#dentalmarketing #clinicgrowth",
    );

    const approval = (await db().query(`select * from approvals where content_id=$1`, [item.id])).rows[0];
    expect(approval.decided_by).toBe(users.approver.id);
    expect(approval.content_hash).toBe(item.content_hash);
    expect(approval.consumed_at).not.toBeNull();

    await expect(publishApproved(item.id, users.approver, { mode: "immediate" })).rejects.toMatchObject({ status: 409 });
    await expect(updateContent(item.id, { caption: "x" }, users.editor)).rejects.toMatchObject({ status: 409 });
    expect(meta.calls.filter((c) => c.path.endsWith("media_publish"))).toHaveLength(1);

    const audit = (await db().query(`select action from audit_log where entity_id=$1 order by id`, [item.id])).rows.map((r) => r.action);
    expect(audit).toEqual(expect.arrayContaining(["content.created", "approval.approve_publish", "publish.started", "publish.succeeded"]));
  });

  it("reports Meta's real error, keeps the approval for an explicit retry, and succeeds on retry", async () => {
    const meta = installFakeMeta();
    meta.failOn = { path: /\/media$/, status: 400, method: "POST" };
    const item = await makeImagePost(users.editor);
    const res = await decide(item.id, approve(item), users.approver);
    expect(res.publish?.ok).toBe(false);
    expect(res.publish?.status).toBe("FAILED");
    expect(JSON.stringify(res.publish?.error)).toContain("Simulated Meta error");
    expect(JSON.stringify(res.publish?.error)).not.toContain("test-meta-token");
    expect((await getContent(item.id)).publish_status).toBe("FAILED");

    meta.failOn = undefined;
    const retry = await retryPublish(item.id, users.approver);
    expect(retry.ok).toBe(true);
    expect((await getContent(item.id)).publish_status).toBe("PUBLISHED");
  });

  it("marks an ambiguous publish failure UNKNOWN and blocks retries until reconciled", async () => {
    const meta = installFakeMeta();
    meta.failOn = { path: /media_publish$/, status: 500 };
    const item = await makeImagePost(users.editor);
    const res = await decide(item.id, approve(item), users.approver);
    expect(res.publish?.status).toBe("UNKNOWN");
    meta.failOn = undefined;
    await expect(retryPublish(item.id, users.approver)).rejects.toMatchObject({ status: 409 });
  });

  it("blocks publishing if the approved media file was modified on disk", async () => {
    const meta = installFakeMeta();
    meta.failOn = { path: /never/, status: 500 };
    const item = await makeImagePost(users.editor);
    fs.appendFileSync(path.join(mediaDir(), item.media[0].storage_key), Buffer.from("tamper"));
    await expect(decide(item.id, approve(item), users.approver)).rejects.toMatchObject({ status: 409 });
    expect(meta.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
});

describe("approve & schedule", () => {
  it("only publishes at the approved time, and editing after approval requires re-approval", async () => {
    const meta = installFakeMeta();
    const item = await makeImagePost(users.editor);
    const when = new Date(Date.now() + 3600_000).toISOString();
    await decide(item.id, approve(item, { action: "APPROVE_SCHEDULE", scheduledFor: when }), users.approver);
    expect((await getContent(item.id)).publish_status).toBe("SCHEDULED");

    expect(await publishDueScheduled(() => undefined)).toHaveLength(0);

    // Edit after approval → approval invalidated, back to pending.
    await updateContent(item.id, { caption: "A changed caption" }, users.editor);
    const edited = await getContent(item.id);
    expect(edited.approval_status).toBe("PENDING_APPROVAL");
    expect(edited.publish_status).toBe("NOT_SCHEDULED");
    await db().query(`update approvals set scheduled_for=now() - interval '1 minute' where content_id=$1`, [item.id]);
    expect(await publishDueScheduled(() => undefined)).toHaveLength(0);
    expect(meta.calls.filter((c) => c.method === "POST")).toHaveLength(0);

    // Re-approve, then time arrives → scheduler publishes.
    await decide(item.id, approve(edited, { action: "APPROVE_SCHEDULE", scheduledFor: when }), users.approver);
    await db().query(`update approvals set scheduled_for=now() - interval '1 minute' where content_id=$1 and invalidated_at is null`, [item.id]);
    const results = await publishDueScheduled(() => undefined);
    expect(results).toHaveLength(1);
    expect((await getContent(item.id)).publish_status).toBe("PUBLISHED");
    expect(await publishDueScheduled(() => undefined)).toHaveLength(0);
  });

  it("rescheduling an approved post invalidates the approval", async () => {
    installFakeMeta();
    const item = await makeImagePost(users.editor);
    await decide(item.id, approve(item, { action: "APPROVE_SCHEDULE", scheduledFor: new Date(Date.now() + 3600_000).toISOString() }), users.approver);
    await updateContent(item.id, { suggestedPublishAt: new Date(Date.now() + 7200_000).toISOString() }, users.editor);
    expect((await getContent(item.id)).approval_status).toBe("PENDING_APPROVAL");
  });

  it("the scheduler cannot publish an Approve & Publish decision or unapproved content", async () => {
    installFakeMeta();
    const item = await makeImagePost(users.editor);
    await expect(publishApproved(item.id, systemActor(), { mode: "scheduled" })).rejects.toMatchObject({ status: 409 });
  });
});

describe("medical content safety", () => {
  it("requires flag acknowledgement and clinician sign-off on the exact version", async () => {
    installFakeMeta();
    const item = await makeImagePost(users.editor, {
      caption: "Our painless whitening gives permanent results. Guaranteed 50 new patients a month!",
    });
    const ids = item.safety_flags.map((f) => f.id);
    expect(ids).toEqual(expect.arrayContaining(["guarantee", "statistic", "treatment_efficacy"]));
    expect(item.requires_clinical_review).toBe(true);

    await expect(decide(item.id, approve(item), users.approver)).rejects.toMatchObject({ status: 400 });
    await expect(decide(item.id, approve(item, { acknowledgedFlags: ids }), users.approver)).rejects.toThrow(/Clinician review/);
    await expect(clinicalReview(item.id, { expectedHash: item.content_hash, note: "" }, users.approver)).rejects.toMatchObject({ status: 403 });

    await clinicalReview(item.id, { expectedHash: item.content_hash, note: "ok" }, users.clinician);
    const res = await decide(item.id, approve(item, { acknowledgedFlags: ids }), users.approver);
    expect(res.publish?.ok).toBe(true);
  });

  it("request changes requires a comment and rejecting stops publishing", async () => {
    installFakeMeta();
    const item = await makeImagePost(users.editor);
    await expect(decide(item.id, approve(item, { action: "REQUEST_CHANGES" }), users.approver)).rejects.toMatchObject({ status: 400 });
    await decide(item.id, approve(item, { action: "REJECT", comment: "off brand" }), users.approver);
    expect((await getContent(item.id)).approval_status).toBe("REJECTED");
    await expect(publishApproved(item.id, users.approver, { mode: "immediate" })).rejects.toMatchObject({ status: 409 });
  });
});

describe("partial updates", () => {
  it("a PATCH only changes the fields it names", async () => {
    installFakeMeta();
    const item = await makeImagePost(users.editor);
    const after = await updateContent(item.id, { notes: "internal note" }, users.editor);
    expect(after.media).toHaveLength(1);
    expect(after.hashtags).toEqual(item.hashtags);
    expect(after.caption).toBe(item.caption);
    expect(after.content_hash).toBe(item.content_hash);
    expect(after.revision).toBe(item.revision);
  });
});
