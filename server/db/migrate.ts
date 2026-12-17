import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "./pool.js";

const here = path.dirname(fileURLToPath(import.meta.url));

function migrationsDir(): string {
  // Works from both server/ (tsx) and dist/server/ (compiled): SQL files stay in the source tree.
  const candidates = [path.join(here, "migrations"), path.resolve(here, "../../../server/db/migrations")];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error("migrations directory not found");
}

export async function migrate(log: (m: string) => void = console.log) {
  const pool = db();
  await pool.query(`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`);
  const dir = migrationsDir();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const applied = new Set((await pool.query("select name from schema_migrations")).rows.map((r) => r.name));
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(sql);
      await client.query("insert into schema_migrations(name) values ($1)", [f]);
      await client.query("commit");
      log(`migration applied: ${f}`);
    } catch (e) {
      await client.query("rollback");
      throw new Error(`migration ${f} failed: ${(e as Error).message}`);
    } finally {
      client.release();
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  migrate()
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
}
