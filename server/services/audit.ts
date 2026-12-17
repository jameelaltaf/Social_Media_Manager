import type { Queryable } from "../db/pool.js";
import { db } from "../db/pool.js";
import type { Actor } from "../lib/actor.js";

export async function audit(
  actor: Actor,
  action: string,
  entityType: string,
  entityId: string | null,
  details: Record<string, unknown> = {},
  q: Queryable = db(),
) {
  await q.query(
    `insert into audit_log(actor_type, actor_id, actor_label, action, entity_type, entity_id, details)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [actor.type, actor.id, actor.label, action, entityType, entityId, JSON.stringify(details)],
  );
}

export async function auditTrail(entityType: string, entityId: string) {
  const r = await db().query(
    `select id, at, actor_type, actor_id, actor_label, action, details from audit_log
     where entity_type=$1 and entity_id=$2 order by id asc`,
    [entityType, entityId],
  );
  return r.rows;
}
