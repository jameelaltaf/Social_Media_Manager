import { config } from "./config.js";
import { createApp } from "./app.js";
import { migrate } from "./db/migrate.js";
import { bootstrapOwner } from "./auth/users.js";
import { startScheduler } from "./services/scheduler.js";

async function main() {
  const c = config();
  await migrate((m) => console.log(`[db] ${m}`));
  await bootstrapOwner(c.BOOTSTRAP_OWNER_EMAIL, c.BOOTSTRAP_OWNER_PASSWORD, (m) => console.log(`[auth] ${m}`));
  if (!c.META_ACCESS_TOKEN) console.warn("[instagram] META_ACCESS_TOKEN not set: publishing and insights are disabled until it is configured");
  if (!c.PUBLIC_BASE_URL.startsWith("https://")) console.warn("[media] PUBLIC_BASE_URL is not https: Instagram cannot fetch media for publishing");
  startScheduler();
  createApp().listen(c.PORT, () => console.log(`[server] listening on :${c.PORT}`));
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
