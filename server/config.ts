import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(8080),
  PUBLIC_BASE_URL: z.string().url().default("http://localhost:8080"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  SESSION_SECRET: z.string().min(16, "SESSION_SECRET must be at least 16 characters"),
  MEDIA_DIR: z.string().default("./data/media"),
  APP_TIMEZONE: z.string().default("America/Toronto"),
  BOOTSTRAP_OWNER_EMAIL: z.string().optional().default(""),
  BOOTSTRAP_OWNER_PASSWORD: z.string().optional().default(""),
  META_GRAPH_HOST: z.string().default("graph.facebook.com"),
  META_GRAPH_VERSION: z.string().default("v23.0"),
  META_ACCESS_TOKEN: z.string().optional().default(""),
  IG_USER_ID: z.string().optional().default(""),
  IG_USERNAME: z.string().optional().default(""),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  ANTHROPIC_MODEL: z.string().default("claude-opus-5-5"),
  SCHEDULER_ENABLED: z
    .string()
    .optional()
    .default("true")
    .transform((v) => v !== "false"),
});

export type Config = z.infer<typeof schema>;

let cached: Config | null = null;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // On Render, fall back to the service's own public https URL when PUBLIC_BASE_URL isn't set.
  const withDefaults = !env.PUBLIC_BASE_URL && env.RENDER_EXTERNAL_URL ? { ...env, PUBLIC_BASE_URL: env.RENDER_EXTERNAL_URL } : env;
  const parsed = schema.safeParse(withDefaults);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${issues}`);
  }
  return parsed.data;
}

export function config(): Config {
  if (!cached) cached = loadConfig();
  return cached;
}

export function setConfigForTests(c: Config) {
  cached = c;
}

/** Values that must never appear in logs, API responses or error messages. */
export function secretValues(): string[] {
  const c = config();
  return [c.META_ACCESS_TOKEN, c.ANTHROPIC_API_KEY, c.SESSION_SECRET, c.BOOTSTRAP_OWNER_PASSWORD].filter(
    (s) => s && s.length >= 8,
  );
}

export function redact(text: string): string {
  let out = text;
  for (const s of secretValues()) out = out.split(s).join("[REDACTED]");
  // Defensive: strip access_token query params of any kind.
  out = out.replace(/(access_token=)[^&\s"']+/gi, "$1[REDACTED]");
  return out;
}
