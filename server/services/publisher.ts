import { db, tx } from "../db/pool.js";
import type { Actor } from "../lib/actor.js";
import { actorRef, can, systemActor } from "../lib/actor.js";
import { conflict, forbidden } from "../lib/errors.js";
import { audit } from "./audit.js";
import { computeContentHash, getContent, publishCaption, publishProblems, type ContentItem } from "./content.js";
import { graph, MetaApiError } from "./instagram/graph.js";
import { getMedia, publicUrl, verifyMediaIntegrity } from "./media.js";

export interface PublishResult {
  ok: boolean;
  attemptId?: string;
  igMediaId?: string;
  permalink?: string | null;
  status: "SUCCEEDED" | "FAILED" | "UNKNOWN" | "BLOCKED";
  error?: unknown;
}

export const pollSettings = { intervalMs: 5000, maxWaitMs: 10 * 60_000 };

/**
 * Validate the approval gate and, only if every check passes, publish via the Graph API.
 * - mode "immediate": an approver just chose Approve & Publish (or explicitly retries a failed publish).
 * - mode "scheduled": the scheduler publishes an Approve & Schedule decision whose time has come.
 */
export async function publishApproved(
  contentId: string,
  actor: Actor,
  opts: { mode: "immediate" | "scheduled" },
): Promise<PublishResult> {
  if (opts.mode === "immediate" && (actor.type !== "user" || !can(actor, "publish"))) {
    throw forbidden("Only an approver can publish");
  }
  if (opts.mode === "scheduled" && actor.type !== "system") throw forbidden("Scheduled publishing runs only from the scheduler");

  // ---- Phase 1: gate checks under row lock; claim the publish slot. ----
  const claim = await tx(async (client) => {
    const item = await getContent(contentId, client, true);
    const ar = await client.query(
      `select a.*, u.active as approver_active, u.role as approver_role from approvals a join users u on u.id=a.decided_by
       where a.content_id=$1 and a.action in ('APPROVE_PUBLISH','APPROVE_SCHEDULE')
         and a.invalidated_at is null and a.consumed_at is null
       order by a.decided_at desc limit 1`,
      [contentId],
    );
    const approval = ar.rows[0];
    const fail = (reason: string): never => {
      throw conflict(`Publishing blocked: ${reason}`);
    };
    if (!approval) fail("there is no valid approval for this content");
    if (item.approval_status !== "APPROVED") fail(`content status is ${item.approval_status}`);
    if (item.publish_status === "PUBLISHED") fail("already published");
    if (!approval.approver_active || !["owner", "approver"].includes(approval.approver_role)) fail("the approver no longer has approval rights");
    if (opts.mode === "scheduled") {
      if (approval.action !== "APPROVE_SCHEDULE") fail("approval was not a scheduling approval");
      if (new Date(approval.scheduled_for).getTime() > Date.now()) fail("scheduled time has not arrived");
    } else if (approval.action === "APPROVE_SCHEDULE") {
      fail("this content is approved for a scheduled time, not immediate publishing");
    }
    const recomputed = computeContentHash({
      igUserId: item.ig_user_id, format: item.format, caption: item.caption, hashtags: item.hashtags, media: item.media,
    });
    if (recomputed !== item.content_hash || approval.content_hash !== item.content_hash || approval.revision !== item.revision) {
      fail("content differs from what was approved");
    }
    if (approval.ig_user_id !== item.ig_user_id) fail("destination account differs from the approved account");
    const problems = publishProblems(item);
    if (problems.length) fail(problems.join("; "));
    for (const m of item.media) {
      if (!(await verifyMediaIntegrity(await getMedia(m.media_asset_id)))) fail(`media file ${m.media_asset_id} is missing or was modified`);
    }
    const done = await client.query(`select 1 from publish_attempts where content_id=$1 and status in ('SUCCEEDED','UNKNOWN')`, [contentId]);
    if (done.rowCount) fail("a previous attempt succeeded or has an unknown outcome; reconcile it first");

    let attemptId: string;
    try {
      const r = await client.query(
        `insert into publish_attempts(content_id, approval_id, content_hash, ig_user_id, status, triggered_by)
         values ($1,$2,$3,$4,'STARTED',$5) returning id`,
        [contentId, approval.id, item.content_hash, item.ig_user_id, actorRef(actor)],
      );
      attemptId = r.rows[0].id;
    } catch (e: any) {
      if (e.code === "23505") fail("another publish attempt is already in progress");
      throw e;
    }
    await client.query(`update approvals set consumed_at=now() where id=$1`, [approval.id]);
    await client.query(`update content_items set publish_status='PUBLISHING', updated_at=now() where id=$1`, [contentId]);
    await audit(actor, "publish.started", "content", contentId, { attemptId, approvalId: approval.id, contentHash: item.content_hash, mode: opts.mode }, client);
    return { item, attemptId: attemptId!, approvalId: approval.id as string };
  }).catch(async (e) => {
    if (e?.status === 409) {
      await audit(actor, "publish.blocked", "content", contentId, { reason: e.message, mode: opts.mode });
    }
    throw e;
  });

  // ---- Phase 2: talk to Meta. ----
  return runPublish(claim.item, claim.attemptId, claim.approvalId, actor);
}

async function setStage(attemptId: string, stage: string, containerIds?: string[]) {
  await db().query(
    `update publish_attempts set stage=$2, container_ids=coalesce($3::jsonb, container_ids) where id=$1`,
    [attemptId, stage, containerIds ? JSON.stringify(containerIds) : null],
  );
}

async function waitForContainer(id: string) {
  const g = graph();
  const start = Date.now();
  for (;;) {
    const s = await g.getContainerStatus(id);
    if (s.status_code === "FINISHED" || s.status_code === undefined) return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") {
      throw new MetaApiError(`Media container ${s.status_code}: ${s.status ?? "no detail from Meta"}`, 200, {}, id);
    }
    if (s.status_code === "PUBLISHED") throw new MetaApiError("Container already published", 200, {}, id);
    if (Date.now() - start > pollSettings.maxWaitMs) throw new MetaApiError("Timed out waiting for Meta to process media", 0, {}, id);
    await new Promise((r) => setTimeout(r, pollSettings.intervalMs));
  }
}

async function runPublish(item: ContentItem, attemptId: string, approvalId: string, actor: Actor): Promise<PublishResult> {
  const g = graph();
  const ig = item.ig_user_id!;
  const caption = publishCaption(item);
  const containers: string[] = [];
  let stage = "containers";
  try {
    const visual = item.media.filter((m) => m.role !== "cover");
    const cover = item.media.find((m) => m.role === "cover");
    const url = (m: (typeof visual)[number]) => publicUrl(m);
    let creationId: string;

    if (item.format === "IMAGE") {
      creationId = (await g.createImageContainer(ig, { imageUrl: url(visual[0]), caption })).id;
      containers.push(creationId);
    } else if (item.format === "STORY") {
      const m = visual[0];
      creationId = m.mime === "video/mp4"
        ? (await g.createVideoContainer(ig, { videoUrl: url(m), kind: "STORIES" })).id
        : (await g.createImageContainer(ig, { imageUrl: url(m), story: true })).id;
      containers.push(creationId);
    } else if (item.format === "REEL") {
      creationId = (await g.createVideoContainer(ig, {
        videoUrl: url(visual[0]), caption, kind: "REELS", coverUrl: cover ? url(cover) : undefined, shareToFeed: true,
      })).id;
      containers.push(creationId);
    } else {
      for (const m of visual) {
        const child = m.mime === "video/mp4"
          ? (await g.createVideoContainer(ig, { videoUrl: url(m), kind: "CAROUSEL_VIDEO" })).id
          : (await g.createImageContainer(ig, { imageUrl: url(m), isCarouselItem: true })).id;
        containers.push(child);
        await setStage(attemptId, "containers", containers);
        await waitForContainer(child);
      }
      creationId = (await g.createCarouselContainer(ig, { children: containers.slice(), caption })).id;
      containers.push(creationId);
    }
    await setStage(attemptId, "processing", containers);
    await waitForContainer(creationId);

    stage = "publish_request";
    await setStage(attemptId, stage, containers);
    const published = await g.publishContainer(ig, creationId);
    if (!published?.id) throw new MetaApiError("Meta did not return a media id for the publish request", 200, {}, "media_publish");

    // Meta confirmed publication with a media id. Fetch the permalink (non-fatal if it fails).
    let permalink: string | null = null;
    let warning: string | undefined;
    try {
      permalink = (await g.getMedia(published.id)).permalink ?? null;
    } catch (e) {
      warning = `Published, but permalink lookup failed: ${(e as Error).message}`;
    }
    await db().query(
      `update publish_attempts set status='SUCCEEDED', stage='done', ig_media_id=$2, permalink=$3, meta_response=$4, finished_at=now() where id=$1`,
      [attemptId, published.id, permalink, JSON.stringify({ publish: published, warning })],
    );
    await db().query(
      `update content_items set publish_status='PUBLISHED', published_media_id=$2, permalink=$3, published_at=now(), updated_at=now() where id=$1`,
      [item.id, published.id, permalink],
    );
    await audit(actor, "publish.succeeded", "content", item.id, { attemptId, approvalId, igMediaId: published.id, permalink, warning });
    return { ok: true, attemptId, igMediaId: published.id, permalink, status: "SUCCEEDED" };
  } catch (e) {
    const err = e instanceof MetaApiError ? e.toJSON() : { message: (e as Error).message };
    // If the failure happened while asking Meta to publish and we got no definitive answer, the post may exist.
    const ambiguous = stage === "publish_request" && (!(e instanceof MetaApiError) || e.httpStatus === 0 || e.httpStatus >= 500);
    const status = ambiguous ? "UNKNOWN" : "FAILED";
    await db().query(
      `update publish_attempts set status=$2, error=$3, container_ids=$4, finished_at=now() where id=$1`,
      [attemptId, status, JSON.stringify({ ...err, stage }), JSON.stringify(containers)],
    );
    await db().query(`update content_items set publish_status='FAILED', updated_at=now() where id=$1`, [item.id]);
    if (!ambiguous) {
      // Nothing was published, so the approval stays valid for an explicit retry by an approver.
      await db().query(`update approvals set consumed_at=null where id=$1`, [approvalId]);
    }
    await audit(actor, ambiguous ? "publish.unknown" : "publish.failed", "content", item.id, { attemptId, stage, error: err });
    return { ok: false, attemptId, status, error: err };
  }
}

/** Retry after a definite failure. Re-runs every gate check against the still-valid approval. */
export async function retryPublish(contentId: string, actor: Actor) {
  const item = await getContent(contentId);
  if (item.publish_status !== "FAILED") throw conflict("Only failed publishes can be retried");
  const a = await db().query(
    `select action from approvals where content_id=$1 and invalidated_at is null and consumed_at is null
       and action in ('APPROVE_PUBLISH','APPROVE_SCHEDULE') order by decided_at desc limit 1`,
    [contentId],
  );
  if (!a.rows[0]) throw conflict("No valid approval to retry with. Approve the content again.");
  if (a.rows[0].action === "APPROVE_SCHEDULE") {
    // Retrying a scheduled post now is a new decision about timing: convert explicitly.
    throw conflict("This post was approved for a scheduled time. Re-approve it with Approve & Publish to publish now.");
  }
  return publishApproved(contentId, actor, { mode: "immediate" });
}

/**
 * Resolve an attempt whose outcome is unknown by asking Meta. Only marks success when Meta shows the post.
 */
export async function reconcileAttempt(attemptId: string, actor: Actor) {
  if (actor.type !== "user" || !can(actor, "publish")) throw forbidden("Only an approver can reconcile");
  const r = await db().query(`select * from publish_attempts where id=$1`, [attemptId]);
  const att = r.rows[0];
  if (!att || att.status !== "UNKNOWN") throw conflict("Only attempts with an unknown outcome can be reconciled");
  const item = await getContent(att.content_id);
  const g = graph();
  const last = (att.container_ids as string[]).at(-1);
  const status = last ? await g.getContainerStatus(last) : null;
  if (status?.status_code === "PUBLISHED") {
    const recent = await g.listMedia(att.ig_user_id, 25);
    const caption = publishCaption(item);
    const match = recent.data.find((m) => (m.caption ?? "") === caption && new Date(m.timestamp) >= new Date(att.started_at));
    if (!match) {
      return { resolved: false, message: "Meta says the container was published but the post could not be matched yet. Try again shortly." };
    }
    await db().query(`update publish_attempts set status='SUCCEEDED', ig_media_id=$2, permalink=$3, finished_at=now() where id=$1`, [
      attemptId, match.id, match.permalink ?? null,
    ]);
    await db().query(
      `update content_items set publish_status='PUBLISHED', published_media_id=$2, permalink=$3, published_at=$4 where id=$1`,
      [item.id, match.id, match.permalink ?? null, match.timestamp],
    );
    await audit(actor, "publish.reconciled_success", "content", item.id, { attemptId, igMediaId: match.id });
    return { resolved: true, published: true, igMediaId: match.id };
  }
  await db().query(`update publish_attempts set status='FAILED' where id=$1`, [attemptId]);
  await db().query(`update approvals set consumed_at=null where id=$1`, [att.approval_id]);
  await audit(actor, "publish.reconciled_not_published", "content", item.id, { attemptId, containerStatus: status?.status_code });
  return { resolved: true, published: false, containerStatus: status?.status_code ?? null };
}

export async function publishDueScheduled(log: (m: string) => void = console.log) {
  const due = await db().query(
    `select c.id from content_items c join approvals a on a.content_id=c.id
     where c.approval_status='APPROVED' and c.publish_status='SCHEDULED' and a.action='APPROVE_SCHEDULE'
       and a.invalidated_at is null and a.consumed_at is null and a.scheduled_for <= now()`,
  );
  const results = [];
  for (const row of due.rows) {
    try {
      const r = await publishApproved(row.id, systemActor("scheduler"), { mode: "scheduled" });
      results.push({ id: row.id, ...r });
      log(`scheduled publish ${row.id}: ${r.status}`);
    } catch (e) {
      results.push({ id: row.id, ok: false, status: "BLOCKED", error: (e as Error).message });
      log(`scheduled publish ${row.id} blocked: ${(e as Error).message}`);
    }
  }
  return results;
}

export async function publishAttempts(contentId: string) {
  return (await db().query(`select * from publish_attempts where content_id=$1 order by started_at desc`, [contentId])).rows;
}
