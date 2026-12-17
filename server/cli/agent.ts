/**
 * Small client for Claude Code agents (and scripts) to work with the Growth Manager API using an agent token.
 *
 *   FD_API_URL=https://your-app.up.railway.app FD_AGENT_TOKEN=fdat_... npm run agent -- GET /api/content?status=PENDING_APPROVAL
 *   npm run agent -- POST /api/research/notes '{"kind":"trend","title":"…","body":"…","sources":["https://…"]}'
 *   npm run agent -- POST /api/content @draft.json
 *
 * The token is read from the environment only and is never printed. Agent tokens cannot approve or publish:
 * the server refuses those actions for non-human actors.
 */
import { readFileSync } from "node:fs";

async function main() {
  const [method = "", path = "", bodyArg] = process.argv.slice(2);
  const base = process.env.FD_API_URL ?? "http://localhost:8080";
  const token = process.env.FD_AGENT_TOKEN ?? "";
  if (!method || !path.startsWith("/api/")) {
    console.error("usage: npm run agent -- <GET|POST|PATCH|PUT|DELETE> /api/<path> [json | @file.json]");
    process.exit(2);
  }
  if (!token.startsWith("fdat_")) {
    console.error("FD_AGENT_TOKEN is not set (create one in Settings → Agent API tokens).");
    process.exit(2);
  }
  const body = bodyArg === undefined ? undefined : bodyArg.startsWith("@") ? readFileSync(bodyArg.slice(1), "utf8") : bodyArg;
  if (body !== undefined) JSON.parse(body); // fail early on invalid JSON
  const res = await fetch(new URL(path, base), {
    method: method.toUpperCase(),
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body,
  });
  const text = await res.text();
  let out: unknown = text;
  try {
    out = JSON.parse(text);
  } catch {
    /* non-JSON response */
  }
  console.log(typeof out === "string" ? out : JSON.stringify(out, null, 2));
  if (!res.ok) process.exit(1);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
