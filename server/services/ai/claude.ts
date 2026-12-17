/**
 * Server-side Claude calls for the agent department. Uses structured outputs so every agent returns
 * schema-validated JSON. Research uses Anthropic's web search tool and must cite source URLs.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { config } from "../../config.js";
import { notConfigured } from "../../lib/errors.js";
import { PILLARS } from "../content.js";
import type { Brand } from "../render/brand.js";

let client: Anthropic | null = null;
export function aiConfigured() {
  return Boolean(config().ANTHROPIC_API_KEY);
}
function anthropic(): Anthropic {
  if (!aiConfigured()) throw notConfigured("Server-side AI is not configured: set ANTHROPIC_API_KEY, or run this agent from Claude Code");
  if (!client) client = new Anthropic({ apiKey: config().ANTHROPIC_API_KEY });
  return client;
}

export function systemPrompt(brand: Brand): string {
  return `You are part of the AI marketing department for ${brand.name}, a specialist digital growth agency.
Instagram page: "${brand.page}" (${brand.handle}). Tagline: "${brand.tagline}".

Positioning: a specialist digital growth agency helping dental and aesthetics clinics attract more patients, generate qualified leads and grow their practices.
Audience (who we want as clients): dental clinic owners, dentists, cosmetic dentists, aesthetic clinic owners, dermatology clinics, med spas, cosmetic treatment providers.
Markets: Canada, United States, United Kingdom, UAE, Australia.
Primary goal: attract clinic owners who could become Firas Digital clients. This is a marketing-agency page for clinic owners, not a patient-education page about treatments.
Content pillars: ${PILLARS.join("; ")}.
Voice: ${brand.voice}

Non-negotiable rules:
- Never invent statistics, studies, client results, case studies, testimonials, follower counts or competitor metrics. If a claim needs a number you do not have from a cited source, write the idea without the number.
- Never promise guaranteed patients, leads, bookings or revenue.
- Never invent treatment benefits or make clinical or before/after claims. If an idea touches clinical outcomes, say so in reviewNotes so a clinician reviews it.
- Respect patient privacy and consent; never suggest using patient images or stories without written consent.
- "Case Studies and Results" content must be framed as templates to fill with real, verified, consented client data, never as real results.
- Music must be described as a direction for properly licensed audio (e.g. Instagram's in-app licensed library or a licensed stock track), never a specific copyrighted song.
- Hashtags: 8–20 relevant tags without the # symbol, mixing niche (clinic marketing) and broad tags. No banned or misleading tags.`;
}

export interface CallOptions {
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  webSearch?: boolean;
  maxSearches?: number;
}

export async function structured<S extends z.ZodType>(
  brand: Brand,
  schema: S,
  task: string,
  opts: CallOptions = {},
): Promise<{ data: z.infer<S>; usage: unknown; model: string }> {
  const c = anthropic();
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: task }];
  for (let turn = 0; turn < 4; turn++) {
    const res = await c.beta.messages.parse({
      model: config().ANTHROPIC_MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [{ type: "text", text: systemPrompt(brand), cache_control: { type: "ephemeral" } }],
      messages,
      output_config: { effort: opts.effort ?? "medium", format: betaZodOutputFormat(schema) },
      ...(opts.webSearch
        ? { tools: [{ type: "web_search_20260318", name: "web_search", max_uses: opts.maxSearches ?? 8 }] }
        : {}),
    });
    if (res.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: res.content as any });
      continue;
    }
    if (res.stop_reason === "refusal") throw new Error("The model declined this request");
    if (res.stop_reason === "max_tokens") throw new Error("The model's response was cut off (max_tokens)");
    if (!res.parsed_output) throw new Error("The model did not return valid structured output");
    return { data: res.parsed_output as z.infer<S>, usage: res.usage, model: res.model };
  }
  throw new Error("Research did not finish after several continuation turns");
}
