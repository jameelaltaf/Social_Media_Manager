import pg from "pg";
import { config } from "../config.js";

let pool: pg.Pool | null = null;

export function db(): pg.Pool {
  if (!pool) {
    const url = config().DATABASE_URL;
    pool = new pg.Pool({
      connectionString: url,
      max: 10,
      ssl: /sslmode=require|neon\.tech/.test(url) ? { rejectUnauthorized: true } : undefined,
    });
  }
  return pool;
}

export type Queryable = pg.Pool | pg.PoolClient;

export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function closeDb() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
