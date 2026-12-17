import { db } from "../../db/pool.js";
import type { Actor } from "../../lib/actor.js";
import { actorRef } from "../../lib/actor.js";
import { redact } from "../../config.js";
import { audit } from "../audit.js";

export const AGENTS = {
  growth_strategist: {
    name: "Growth Strategist",
    duties: ["Monthly growth strategy", "Content pillar priorities", "Audience segments & pain points", "Enquiry opportunities"],
  },
  competitor_researcher: {
    name: "Competitor Researcher",
    duties: ["Dental & aesthetics agency research", "Positioning analysis", "Content gaps", "Industry trends (cited sources only)"],
  },
  content_strategist: {
    name: "Content Strategist",
    duties: ["Weekly content calendar", "Format mix (Reels, carousels, statics, stories)", "Posting times"],
  },
  creative_director: {
    name: "Creative Director",
    duties: ["Visual concepts", "Carousel & image rendering", "Reel storyboards & motion render", "Video generation prompts"],
  },
  copywriter: {
    name: "Copywriting Specialist",
    duties: ["Captions & hooks", "Headlines & CTAs", "Hashtags", "Carousel copy & Reel scripts"],
  },
  analytics_specialist: {
    name: "Analytics Specialist",
    duties: ["Instagram insights sync", "Weekly & monthly reports", "Best/weak content", "Next-week recommendations"],
  },
} as const;
export type AgentKey = keyof typeof AGENTS;

export interface RunContext {
  runId: string;
  log: (message: string, data?: unknown, level?: "info" | "warn" | "error") => Promise<void>;
}

export async function runAgent<T>(
  agent: AgentKey,
  task: string,
  trigger: "manual" | "scheduled" | "claude_code",
  actor: Actor,
  input: Record<string, unknown>,
  fn: (ctx: RunContext) => Promise<T>,
): Promise<{ runId: string; output: T }> {
  const r = await db().query(
    `insert into agent_runs(agent, task, trigger, status, input, started_by) values ($1,$2,$3,'RUNNING',$4,$5) returning id`,
    [agent, task, trigger, JSON.stringify(input), actorRef(actor)],
  );
  const runId = r.rows[0].id as string;
  const log: RunContext["log"] = async (message, data, level = "info") => {
    await db().query(`insert into agent_logs(run_id, level, message, data) values ($1,$2,$3,$4)`, [
      runId, level, redact(message), data === undefined ? null : JSON.stringify(data),
    ]);
  };
  try {
    const output = await fn({ runId, log });
    await db().query(`update agent_runs set status='SUCCEEDED', output=$2, finished_at=now() where id=$1`, [
      runId, JSON.stringify(output ?? null),
    ]);
    return { runId, output };
  } catch (e) {
    const msg = redact((e as Error).message || String(e));
    await log(msg, (e as any)?.details ?? (e as any)?.meta, "error").catch(() => undefined);
    await db().query(`update agent_runs set status='FAILED', error=$2, finished_at=now() where id=$1`, [runId, msg]);
    await audit(actor, "agent.failed", "agent_run", runId, { agent, task, error: msg });
    throw e;
  }
}

/** Lets Claude Code sessions record their own runs (research done with MCP tools, video generation, etc.). */
export async function recordExternalRun(
  actor: Actor,
  input: { agent: AgentKey; task: string; status: "SUCCEEDED" | "FAILED"; output?: unknown; error?: string; logs?: { level?: "info" | "warn" | "error"; message: string }[] },
) {
  const r = await db().query(
    `insert into agent_runs(agent, task, trigger, status, input, output, error, started_by, finished_at)
     values ($1,$2,'claude_code',$3,'{}',$4,$5,$6, now()) returning id`,
    [input.agent, input.task, input.status, JSON.stringify(input.output ?? null), input.error ?? null, actorRef(actor)],
  );
  for (const l of input.logs ?? []) {
    await db().query(`insert into agent_logs(run_id, level, message) values ($1,$2,$3)`, [r.rows[0].id, l.level ?? "info", redact(l.message)]);
  }
  return { runId: r.rows[0].id };
}
