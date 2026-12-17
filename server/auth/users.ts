import { db } from "../db/pool.js";
import { hashPassword, randomToken, sha256, verifyPassword } from "./passwords.js";
import type { Actor, Role } from "../lib/actor.js";
import { badRequest } from "../lib/errors.js";

const SESSION_DAYS = 7;

export async function createUser(input: {
  email: string;
  name: string;
  password: string;
  role: Role;
  clinicalReviewer?: boolean;
}) {
  const email = input.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw badRequest("Invalid email");
  const hash = await hashPassword(input.password);
  const r = await db().query(
    `insert into users(email, name, password_hash, role, clinical_reviewer) values ($1,$2,$3,$4,$5)
     returning id, email, name, role, clinical_reviewer, active, created_at`,
    [email, input.name, hash, input.role, input.clinicalReviewer ?? false],
  );
  return r.rows[0];
}

export async function login(email: string, password: string): Promise<{ token: string; user: any } | null> {
  const r = await db().query(`select * from users where email=$1 and active`, [email.trim().toLowerCase()]);
  const user = r.rows[0];
  // Always run a hash comparison to keep timing similar for unknown emails.
  const ok = user
    ? await verifyPassword(password, user.password_hash)
    : await verifyPassword(password, "scrypt$AAAAAAAAAAAAAAAAAAAAAA==$" + "A".repeat(86) + "==");
  if (!user || !ok) return null;
  const token = randomToken("fds");
  await db().query(`insert into sessions(id, user_id, expires_at) values ($1,$2, now() + interval '${SESSION_DAYS} days')`, [
    sha256(token),
    user.id,
  ]);
  return { token, user: publicUser(user) };
}

export async function logout(token: string) {
  await db().query(`update sessions set revoked_at=now() where id=$1`, [sha256(token)]);
}

export function publicUser(u: any) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, clinicalReviewer: u.clinical_reviewer, active: u.active };
}

export async function actorFromSession(token: string): Promise<Actor | null> {
  const r = await db().query(
    `select u.* from sessions s join users u on u.id=s.user_id
     where s.id=$1 and s.revoked_at is null and s.expires_at > now() and u.active`,
    [sha256(token)],
  );
  const u = r.rows[0];
  if (!u) return null;
  return { type: "user", id: u.id, label: u.name || u.email, role: u.role, clinicalReviewer: u.clinical_reviewer };
}

export async function actorFromApiToken(token: string): Promise<Actor | null> {
  const r = await db().query(
    `update api_tokens set last_used_at=now() where token_hash=$1 and revoked_at is null returning id, name`,
    [sha256(token)],
  );
  const t = r.rows[0];
  return t ? { type: "agent", id: t.id, label: `agent:${t.name}` } : null;
}

export async function createApiToken(name: string, createdBy: string) {
  const token = randomToken("fdat");
  const r = await db().query(
    `insert into api_tokens(name, token_hash, created_by) values ($1,$2,$3) returning id, name, created_at`,
    [name, sha256(token), createdBy],
  );
  return { ...r.rows[0], token };
}

export async function bootstrapOwner(email: string, password: string, log: (m: string) => void) {
  if (!email || !password) return;
  const count = (await db().query(`select count(*)::int as n from users`)).rows[0].n;
  if (count > 0) return;
  await createUser({ email, name: "Owner", password, role: "owner", clinicalReviewer: false });
  log(`bootstrap owner account created for ${email}`);
}
