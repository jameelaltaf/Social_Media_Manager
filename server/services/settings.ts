import { z } from "zod";
import { db } from "../db/pool.js";
import type { Actor } from "../lib/actor.js";
import { actorRef } from "../lib/actor.js";
import { badRequest } from "../lib/errors.js";
import { audit } from "./audit.js";
import { brandSchema } from "./render/brand.js";
import { config } from "../config.js";

export const settingSchemas = {
  brand: brandSchema,
  content_targets: z.object({
    reels: z.number().int().min(0).max(14).default(3),
    carousels: z.number().int().min(0).max(14).default(2),
    statics: z.number().int().min(0).max(14).default(1),
    storiesPerDay: z.number().int().min(0).max(5).default(1),
    note: z.string().default("Initial targets, adjusted from performance and production capacity — not quotas."),
  }),
  posting: z.object({
    timezone: z.string().default("America/Toronto"),
    defaultTimes: z.array(z.string().regex(/^\d{2}:\d{2}$/)).default(["09:00", "12:30", "18:00"]),
    /** Master switch for scheduled publishing. Approvals are still required when on. */
    scheduledPublishingEnabled: z.boolean().default(true),
  }),
  content_preferences: z.object({
    avoidTopics: z.array(z.string()).default([]),
    preferredCtas: z.array(z.string()).default(["DM us 'GROW' for a free growth audit", "Follow for weekly clinic growth tips", "Save this for your next team meeting"]),
    notes: z.string().default(""),
  }),
} as const;
export type SettingKey = keyof typeof settingSchemas;

export async function getSetting<K extends SettingKey>(key: K): Promise<z.infer<(typeof settingSchemas)[K]>> {
  const r = await db().query(`select value from settings where key=$1`, [key]);
  const base = key === "posting" && !r.rows[0] ? { timezone: config().APP_TIMEZONE } : r.rows[0]?.value ?? {};
  return settingSchemas[key].parse(base) as any;
}

export async function setSetting(key: string, value: unknown, actor: Actor) {
  if (!(key in settingSchemas)) throw badRequest(`Unknown setting ${key}`);
  const schema = settingSchemas[key as SettingKey];
  const parsed = schema.parse(value);
  if (key === "posting") {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: (parsed as any).timezone });
    } catch {
      throw badRequest("Unknown timezone");
    }
  }
  await db().query(
    `insert into settings(key, value, updated_by) values ($1,$2,$3)
     on conflict (key) do update set value=excluded.value, updated_by=excluded.updated_by, updated_at=now()`,
    [key, JSON.stringify(parsed), actorRef(actor)],
  );
  await audit(actor, "settings.updated", "settings", key, { value: parsed });
  return parsed;
}

export async function allSettings() {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(settingSchemas) as SettingKey[]) out[k] = await getSetting(k);
  return out;
}
