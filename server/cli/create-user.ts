/** Usage: npm run user:create -- --email you@x.com --name "You" --role owner [--clinical] (password read from FD_PASSWORD env) */
import { createUser } from "../auth/users.js";
import { migrate } from "../db/migrate.js";
import { closeDb } from "../db/pool.js";

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};
const password = process.env.FD_PASSWORD;
if (!password) {
  console.error("Set FD_PASSWORD in the environment (not on the command line)");
  process.exit(1);
}
await migrate(() => undefined);
const u = await createUser({
  email: arg("email") ?? "",
  name: arg("name") ?? "User",
  role: (arg("role") ?? "viewer") as any,
  clinicalReviewer: process.argv.includes("--clinical"),
  password,
});
console.log(`created ${u.email} (${u.role})`);
await closeDb();
