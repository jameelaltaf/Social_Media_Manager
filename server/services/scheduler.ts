import cron from "node-cron";
import { db } from "../db/pool.js";
import { systemActor } from "../lib/actor.js";
import { addDays, mondayOf } from "../lib/time.js";
import { config } from "../config.js";
import { competitorResearch, monthlyStrategy, produceContent, weeklyCalendar, weeklyReport } from "./agents/department.js";
import { runAgent } from "./agents/runner.js";
import { publishProblems, listContent } from "./content.js";
import { syncAccountInsights, syncMediaInsights, verifyAccount, verifyPublished } from "./insights.js";
import { publishDueScheduled } from "./publisher.js";
import { getSetting } from "./settings.js";

const actor = systemActor("scheduler");

/** Postgres advisory lock so only one app instance runs a given job at a time. */
async function withLock(name: string, fn: () => Promise<unknown>) {
  const key = [...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7);
  const client = await db().connect();
  try {
    const got = (await client.query(`select pg_try_advisory_lock($1) as ok`, [key])).rows[0].ok;
    if (!got) return;
    try {
      await fn();
    } finally {
      await client.query(`select pg_advisory_unlock($1)`, [key]);
    }
  } finally {
    client.release();
  }
}

export const jobs = {
  async publishDue() {
    const posting = await getSetting("posting");
    if (!posting.scheduledPublishingEnabled) return;
    await publishDueScheduled((m) => console.log(`[scheduler] ${m}`));
  },
  async dailyInsights() {
    await runAgent("analytics_specialist", "Daily insights sync & publish status check", "scheduled", actor, {}, async ({ log }) => {
      await verifyAccount(actor);
      const acct = await syncAccountInsights(actor);
      const media = await syncMediaInsights(actor);
      const verify = await verifyPublished(actor);
      if (verify.problems.length) await log("Published posts that could not be found on Instagram", verify.problems, "warn");
      return { accountSnapshot: acct.id, mediaSnapshots: media.length, verify };
    });
  },
  async monday() {
    await competitorResearch(actor, "scheduled");
    await weeklyReport(actor, "scheduled", "week");
  },
  async tuesday() {
    const tz = (await getSetting("posting")).timezone;
    const month = new Date().toISOString().slice(0, 7) + "-01";
    const has = await db().query(`select 1 from strategies where period_type='month' and period_start=$1`, [month]);
    if (!has.rowCount) await monthlyStrategy(actor, "scheduled", month);
    await weeklyCalendar(actor, "scheduled", addDays(mondayOf(new Date(), tz), 7));
  },
  async wednesday() {
    const tz = (await getSetting("posting")).timezone;
    const next = addDays(mondayOf(new Date(), tz), 7);
    const items = await listContent({ from: `${next}T00:00:00Z`, to: `${addDays(next, 8)}T00:00:00Z`, status: "PENDING_APPROVAL,CHANGES_REQUESTED" });
    for (const it of items.filter((i) => i.media.length === 0 || i.approval_status === "CHANGES_REQUESTED")) {
      try {
        await produceContent(actor, "scheduled", it.id);
      } catch (e) {
        console.error(`[scheduler] produce ${it.code} failed: ${(e as Error).message}`);
      }
    }
  },
  async thursday() {
    await runAgent("content_strategist", "Present completed content for approval", "scheduled", actor, {}, async ({ log }) => {
      const pending = await listContent({ status: "PENDING_APPROVAL" });
      const ready = pending.filter((p) => publishProblems(p).length === 0);
      await log(`${ready.length} item(s) ready for your approval; ${pending.length - ready.length} still need creative work`, {
        ready: ready.map((r) => r.code),
      });
      return { ready: ready.length, notReady: pending.length - ready.length };
    });
  },
  async monthlyReport() {
    await weeklyReport(actor, "scheduled", "month");
  },
};

export function startScheduler() {
  if (!config().SCHEDULER_ENABLED) return;
  const tz = config().APP_TIMEZONE;
  const safe = (name: string, fn: () => Promise<unknown>) => () =>
    withLock(name, fn).catch((e) => console.error(`[scheduler] ${name} failed: ${(e as Error).message}`));
  // Approved scheduled posts are checked every 5 minutes; publishing still requires a valid approval.
  cron.schedule("*/5 * * * *", safe("publishDue", jobs.publishDue), { timezone: tz });
  cron.schedule("15 7 * * *", safe("dailyInsights", jobs.dailyInsights), { timezone: tz });
  cron.schedule("0 8 * * 1", safe("monday", jobs.monday), { timezone: tz });
  cron.schedule("0 8 * * 2", safe("tuesday", jobs.tuesday), { timezone: tz });
  cron.schedule("0 8 * * 3", safe("wednesday", jobs.wednesday), { timezone: tz });
  cron.schedule("0 8 * * 4", safe("thursday", jobs.thursday), { timezone: tz });
  cron.schedule("30 8 1 * *", safe("monthlyReport", jobs.monthlyReport), { timezone: tz });
  console.log(`[scheduler] started (${tz})`);
}
