import { z } from "zod";
import { db, tx } from "../db/pool.js";
import type { Actor } from "../lib/actor.js";
import { can } from "../lib/actor.js";
import { badRequest, conflict, forbidden } from "../lib/errors.js";
import { audit } from "./audit.js";
import { getContent, publishProblems } from "./content.js";
import { publishApproved, type PublishResult } from "./publisher.js";

export const decisionSchema = z.object({
  action: z.enum(["APPROVE_PUBLISH", "APPROVE_SCHEDULE", "REQUEST_CHANGES", "REJECT", "SAVE_DRAFT"]),
  /** The content hash and revision the approver was looking at. Approval is refused if anything changed since. */
  expectedHash: z.string().length(64),
  expectedRevision: z.number().int().positive(),
  scheduledFor: z.string().datetime({ offset: true }).optional(),
  comment: z.string().max(5000).default(""),
  acknowledgedFlags: z.array(z.string()).default([]),
});
export type Decision = z.infer<typeof decisionSchema>;

const STATUS: Record<Decision["action"], string> = {
  APPROVE_PUBLISH: "APPROVED",
  APPROVE_SCHEDULE: "APPROVED",
  REQUEST_CHANGES: "CHANGES_REQUESTED",
  REJECT: "REJECTED",
  SAVE_DRAFT: "DRAFT",
};

export interface DecisionResult {
  approvalId: string;
  status: string;
  publish?: PublishResult;
}

export async function decide(contentId: string, input: Decision, actor: Actor): Promise<DecisionResult> {
  const d = decisionSchema.parse(input);
  if (actor.type !== "user") throw forbidden("Only a signed-in person can make approval decisions");
  const isApproval = d.action === "APPROVE_PUBLISH" || d.action === "APPROVE_SCHEDULE";
  if (d.action === "SAVE_DRAFT" ? !can(actor, "edit_content") : !can(actor, "approve")) {
    throw forbidden(`Your role cannot perform ${d.action}`);
  }

  const approvalId = await tx(async (client) => {
    const item = await getContent(contentId, client, true);
    if (item.publish_status === "PUBLISHED") throw conflict("This content has already been published");
    if (item.publish_status === "PUBLISHING") throw conflict("This content is being published right now");
    if (item.content_hash !== d.expectedHash || item.revision !== d.expectedRevision) {
      throw conflict("The content changed since you opened it. Review the latest version before deciding.", {
        currentRevision: item.revision,
        currentHash: item.content_hash,
      });
    }

    let scheduledFor: Date | null = null;
    if (isApproval) {
      const problems = publishProblems(item);
      if (problems.length) throw badRequest("This content cannot be published yet", { problems });
      const missing = item.safety_flags.map((f) => f.id).filter((id) => !d.acknowledgedFlags.includes(id));
      if (missing.length) throw badRequest("Acknowledge every safety flag before approving", { missing });
      if (item.requires_clinical_review && item.clinical_review?.content_hash !== item.content_hash) {
        throw badRequest("Clinician review is required for this exact version before it can be approved");
      }
      if (d.action === "APPROVE_SCHEDULE") {
        if (!d.scheduledFor) throw badRequest("Choose a publishing date and time");
        scheduledFor = new Date(d.scheduledFor);
        if (scheduledFor.getTime() < Date.now() + 60_000) throw badRequest("Scheduled time must be at least a minute in the future");
      }
    }
    if (d.action === "REQUEST_CHANGES" && !d.comment.trim()) throw badRequest("Describe the changes you want");

    // Any earlier unconsumed approval is superseded by this decision.
    await client.query(
      `update approvals set invalidated_at=now(), invalidated_reason='superseded by a newer decision'
       where content_id=$1 and invalidated_at is null and consumed_at is null and action in ('APPROVE_PUBLISH','APPROVE_SCHEDULE')`,
      [contentId],
    );
    const r = await client.query(
      `insert into approvals(content_id, revision, content_hash, ig_user_id, action, scheduled_for, comment, acknowledged_flags, decided_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [contentId, item.revision, item.content_hash, item.ig_user_id, d.action, scheduledFor, d.comment,
        JSON.stringify(item.safety_flags.map((f) => f.id)), actor.id],
    );
    await client.query(
      `update content_items set approval_status=$2,
         publish_status=case when $3::boolean then 'SCHEDULED' when $2='APPROVED' then publish_status else 'NOT_SCHEDULED' end,
         suggested_publish_at=coalesce($4, suggested_publish_at), updated_at=now()
       where id=$1`,
      [contentId, STATUS[d.action], d.action === "APPROVE_SCHEDULE", scheduledFor],
    );
    await audit(actor, `approval.${d.action.toLowerCase()}`, "content", contentId, {
      approvalId: r.rows[0].id,
      revision: item.revision,
      contentHash: item.content_hash,
      igUserId: item.ig_user_id,
      scheduledFor,
      comment: d.comment,
    }, client);
    return r.rows[0].id as string;
  });

  const result: DecisionResult = { approvalId, status: STATUS[d.action] };
  if (d.action === "APPROVE_PUBLISH") {
    result.publish = await publishApproved(contentId, actor, { mode: "immediate" });
  }
  return result;
}

export async function clinicalReview(contentId: string, input: { expectedHash: string; note: string }, actor: Actor) {
  if (actor.type !== "user" || !can(actor, "clinical_review")) throw forbidden("Only a designated clinical reviewer can sign off");
  return tx(async (client) => {
    const item = await getContent(contentId, client, true);
    if (item.content_hash !== input.expectedHash) throw conflict("Content changed since you opened it. Review the latest version.");
    const review = { by: actor.id, byName: actor.label, at: new Date().toISOString(), content_hash: item.content_hash, note: input.note };
    await client.query(`update content_items set clinical_review=$2, updated_at=now() where id=$1`, [contentId, JSON.stringify(review)]);
    await audit(actor, "content.clinical_review", "content", contentId, review, client);
    return review;
  });
}

export async function approvalHistory(contentId: string) {
  const r = await db().query(
    `select a.*, u.name as decided_by_name, u.email as decided_by_email from approvals a join users u on u.id=a.decided_by
     where content_id=$1 order by decided_at desc`,
    [contentId],
  );
  return r.rows;
}
